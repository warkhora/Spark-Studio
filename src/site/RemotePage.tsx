/* Mobile Remote, the phone's half: sparkstudioai.vercel.app/remote#<link>.
   Shows what Spark is doing on the paired computer, and sends prompts, Accept/Deny and
   pause/stop through the link's inbox. The computer decides what to do with each. */

import { useEffect, useMemo, useState } from "react";
import { addDoc, collection, doc, onSnapshot, serverTimestamp, Timestamp } from "firebase/firestore";
import { db } from "@/core/firebase";

interface Task {
  sid: string;
  title: string;
  kind: string;
  state: string;
  label: string;
  snippet: string;
  at: number;
}
interface Prompt {
  sid: string;
  blockId: string;
  kind: "permission" | "approval" | "question";
  title: string;
  detail: string;
  ghost: boolean;
}
interface Link {
  device: string;
  tasks: Task[];
  prompts: Prompt[];
  running: string | null;
  allowDecide: boolean;
  expiresAt: Timestamp;
  updatedAt: number;
}

const KIND: Record<string, string> = { chat: "Chat", code: "Code", cowork: "Cowork", buddy: "SparkBuddy", "3d": "3D Sandbox", ghosthand: "Ghosthand" };
const DOT: Record<string, string> = { needs: "#f5a524", working: "var(--color-spark)", queued: "#6ea8fe", paused: "#f5a524", done: "#34d399", idle: "#555" };

const link = () => decodeURIComponent(location.hash.replace(/^#/, "")).trim();

export default function RemotePage() {
  const id = useMemo(link, []);
  const [data, setData] = useState<Link | null>(null);
  const [state, setState] = useState<"loading" | "live" | "gone" | "none">(id.length >= 32 ? "loading" : "none");
  const [sent, setSent] = useState<Record<string, string>>({});
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const [note, setNote] = useState("");

  // a new code opened in this same tab
  useEffect(() => {
    const again = () => location.reload();
    window.addEventListener("hashchange", again);
    return () => window.removeEventListener("hashchange", again);
  }, []);

  useEffect(() => {
    document.title = "Spark Studio · Mobile Remote";
    if (id.length < 32) return;
    return onSnapshot(
      doc(db, "remote_links", id),
      (snap) => {
        if (!snap.exists()) return setState("gone");
        const d = snap.data() as Link;
        if (d.expiresAt?.toMillis() < Date.now()) return setState("gone");
        setData(d);
        setState("live");
      },
      () => setState("gone")
    );
  }, [id]);

  useEffect(() => {
    if (!to && data?.tasks.length) setTo((data.tasks.find((t) => t.sid === data.running) ?? data.tasks[0]).sid);
  }, [data, to]);

  const send = async (item: Record<string, string>, key: string, label: string) => {
    setSent((s) => ({ ...s, [key]: "Sending…" }));
    try {
      await addDoc(collection(db, "remote_links", id, "inbox"), { ...item, at: serverTimestamp() });
      setSent((s) => ({ ...s, [key]: label }));
      return true;
    } catch {
      setSent((s) => ({ ...s, [key]: "Couldn't send. Is the code still on?" }));
      return false;
    }
  };

  const prompt = async () => {
    const t = text.trim();
    if (!t) return;
    if (await send({ kind: "prompt", sid: to, text: t.slice(0, 4000) }, "prompt", "Sent to your computer.")) {
      setText("");
      setNote("Sent. Spark starts on it, or queues it if it's busy.");
    }
  };

  return (
    <div className="mx-auto min-h-screen max-w-[560px] px-4 pb-16 pt-5 text-fg" style={{ fontFamily: "Inter, system-ui, sans-serif" }}>
      <header className="flex items-center gap-2.5">
        <img src="/favicon.svg" alt="" className="size-7" />
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">Mobile Remote</div>
          <div className="truncate text-[12px] text-faint">{state === "live" && data ? data.device : "Spark Studio"}</div>
        </div>
        {state === "live" && <span className="flex items-center gap-1.5 text-[12px] text-muted"><span className="size-2 rounded-full bg-ok" />Connected</span>}
      </header>

      {state === "none" && (
        <Card>
          <p className="text-[14px] font-medium">Pair this phone with Spark Studio</p>
          <p className="mt-1.5 text-[13px] text-muted">On your computer, open Mission Control (Ctrl+Shift+M), choose Mobile Remote, then Pair a phone, and scan the code with this phone's camera.</p>
        </Card>
      )}
      {state === "loading" && <p className="mt-10 text-center text-[13px] text-faint">Connecting…</p>}
      {state === "gone" && (
        <Card>
          <p className="text-[14px] font-medium">This code doesn't work any more</p>
          <p className="mt-1.5 text-[13px] text-muted">It was turned off on the computer, replaced by a new one, or it expired. Make a new code in Mission Control, Mobile Remote.</p>
        </Card>
      )}

      {state === "live" && data && (
        <>
          {data.prompts.length > 0 && (
            <section className="mt-5">
              <h2 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-faint">Needs you</h2>
              <div className="grid gap-2.5">
                {data.prompts.map((p) => {
                  const task = data.tasks.find((t) => t.sid === p.sid);
                  const done = sent[p.blockId];
                  return (
                    <Card key={p.blockId} warn>
                      <div className="text-[12px] text-faint">{p.ghost ? "Ghosthand · " : ""}{task?.title ?? "A conversation"}</div>
                      <div className="mt-0.5 text-[14px] font-medium">{p.title}</div>
                      {p.detail && <div className="mt-1 break-words text-[12.5px] text-muted">{p.detail}</div>}
                      {p.kind === "question" ? (
                        <p className="mt-2.5 text-[12.5px] text-faint">Answer this one on your computer.</p>
                      ) : !data.allowDecide ? (
                        <p className="mt-2.5 text-[12.5px] text-faint">Accept and Deny from the phone are off on your computer.</p>
                      ) : done ? (
                        <p className="mt-2.5 text-[12.5px] text-muted">{done}</p>
                      ) : (
                        <div className="mt-3 grid grid-cols-2 gap-2">
                          <Btn onClick={() => void send({ kind: "decide", sid: p.sid, blockId: p.blockId, decision: "deny" }, p.blockId, "Denied.")}>Deny</Btn>
                          <Btn primary onClick={() => void send({ kind: "decide", sid: p.sid, blockId: p.blockId, decision: "once" }, p.blockId, "Accepted.")}>Accept</Btn>
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
            </section>
          )}

          <section className="mt-5">
            <h2 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-faint">Tasks</h2>
            <div className="grid gap-2">
              {data.tasks.length === 0 && <p className="text-[13px] text-faint">Nothing yet.</p>}
              {data.tasks.map((t) => (
                <Card key={t.sid}>
                  <div className="flex items-start gap-2.5">
                    <span className="mt-1.5 size-2 flex-none rounded-full" style={{ background: DOT[t.state] ?? "#555" }} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[14px] font-medium">{t.title}</span>
                        <span className="flex-none rounded border border-line px-1.5 text-[10.5px] text-faint">{KIND[t.kind] ?? t.kind}</span>
                      </div>
                      <div className="text-[12.5px] text-muted">{t.label}</div>
                      {t.snippet && <div className="mt-1 line-clamp-2 text-[12px] text-faint">{t.snippet}</div>}
                      {data.running === t.sid && (
                        <div className="mt-2.5 grid grid-cols-2 gap-2">
                          {sent[`run:${t.sid}`] ? (
                            <p className="col-span-2 text-[12.5px] text-muted">{sent[`run:${t.sid}`]}</p>
                          ) : (
                            <>
                              <Btn onClick={() => void send({ kind: "pause", sid: t.sid }, `run:${t.sid}`, "Pausing…")}>Pause</Btn>
                              <Btn onClick={() => void send({ kind: "stop", sid: t.sid }, `run:${t.sid}`, "Stopping…")}>Stop</Btn>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          </section>

          <section className="mt-5">
            <h2 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-faint">Send a prompt</h2>
            <Card>
              <select value={to} onChange={(e) => setTo(e.target.value)} className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-[13.5px] text-fg" aria-label="Conversation">
                {data.tasks.map((t) => (
                  <option key={t.sid} value={t.sid}>
                    {t.title}
                  </option>
                ))}
              </select>
              <textarea
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setNote("");
                }}
                rows={3}
                placeholder="Ask Spark to do something…"
                className="mt-2 w-full resize-none rounded-lg border border-line bg-panel px-3 py-2 text-[14px] text-fg outline-none"
              />
              <div className="mt-2 flex items-center gap-3">
                <span className="min-w-0 flex-1 text-[12px] text-faint">{note || sent.prompt || ""}</span>
                <Btn primary disabled={!text.trim() || !to} onClick={() => void prompt()}>
                  Send
                </Btn>
              </div>
            </Card>
          </section>

          <p className="mt-6 text-center text-[11.5px] text-faint">
            This link works until {data.expiresAt.toDate().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} or until it's turned off on your computer. Don't share it.
          </p>
        </>
      )}
    </div>
  );
}

function Card({ children, warn }: { children: React.ReactNode; warn?: boolean }) {
  return <div className="mt-3 rounded-2xl border bg-raised px-4 py-3.5 first:mt-0" style={{ borderColor: warn ? "rgba(245,165,36,0.45)" : "var(--color-line)" }}>{children}</div>;
}

function Btn({ children, onClick, primary, disabled }: { children: React.ReactNode; onClick: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={primary ? "rounded-xl bg-fg px-4 py-2.5 text-[14px] font-medium text-bg disabled:opacity-40" : "rounded-xl border border-line-strong px-4 py-2.5 text-[14px] text-fg disabled:opacity-40"}
    >
      {children}
    </button>
  );
}
