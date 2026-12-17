/* After Spark closed in the middle of a task: one quiet card that offers to carry on. */

import { useMemo, useState } from "react";
import { interruptedAtStart, useStore } from "@/state/store";
import { IconRefresh, IconX } from "./icons";
import { Button } from "./primitives";

export function ResumeCard() {
  const [gone, setGone] = useState(false);
  const running = useStore((s) => !!s.running);
  // still paused (not resumed or answered since), and the conversation is still there
  const sessions = useStore((s) => s.sessions);
  const items = useMemo(
    () =>
      interruptedAtStart
        .map((i) => {
          const ses = sessions.find((x) => x.id === i.sid);
          const m = ses?.messages.find((x) => x.id === i.mid);
          return ses && m?.status === "paused" ? { ...i, title: ses.buddy?.name ?? ses.title } : null;
        })
        .filter((x): x is { sid: string; mid: string; title: string } => !!x),
    [sessions]
  );
  if (gone || !items.length) return null;
  const resume = (sid: string, mid: string) => {
    const st = useStore.getState();
    st.openTarget(sid);
    st.resume(mid);
  };
  return (
    <div role="status" className="resume-card card glass fixed right-4 top-14 z-40 w-[340px] rounded-xl border border-line-strong bg-panel p-3.5 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.7)]">
      <div className="flex items-start gap-2.5">
        <IconRefresh size={15} className="mt-0.5 flex-none text-spark" />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium">Resume interrupted work</div>
          <p className="mt-0.5 text-[12px] text-muted">
            Spark closed while {items.length === 1 ? "a task was" : `${items.length} tasks were`} working. Everything up to the last step is saved.
          </p>
        </div>
        <button onClick={() => setGone(true)} className="grid size-6 flex-none place-items-center rounded-md text-faint hover:bg-hover hover:text-fg" aria-label="Not now">
          <IconX size={12} />
        </button>
      </div>
      <div className="mt-2.5 flex flex-col gap-1.5">
        {items.slice(0, 4).map((i) => (
          <div key={i.mid} className="flex items-center gap-2 rounded-lg border border-line bg-raised px-2.5 py-1.5">
            <span className="min-w-0 flex-1 truncate text-[12.5px]">{i.title}</span>
            <Button size="sm" variant="primary" disabled={running} onClick={() => resume(i.sid, i.mid)}>
              Resume
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
