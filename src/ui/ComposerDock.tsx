/* What sits on top of the prompt box: waiting messages, an answer on the side, the way back from an undo. */

import { useAside } from "@/state/aside";
import { useCheckpoints } from "@/state/checkpoints";
import { useCompose } from "@/state/compose";
import { useQueue } from "@/state/queue";
import { useStore } from "@/state/store";
import { Markdown } from "./chat/Markdown";
import { IconFile, IconFolder, IconUndo, IconX } from "./icons";
import { cx, PopoverPanel } from "./primitives";

const link = "flex-none text-muted underline decoration-line-strong underline-offset-4 hover:text-fg";

export function ComposerDock({ sid }: { sid: string }) {
  return (
    <div className="mx-auto w-full max-w-[760px]">
      <AsideCard sid={sid} />
      <Waiting sid={sid} />
      <Rewound sid={sid} />
    </div>
  );
}

function Waiting({ sid }: { sid: string }) {
  const items = useQueue((s) => s.items[sid]);
  const remove = useQueue((s) => s.remove);
  const running = useStore((s) => s.running);
  const steer = useStore((s) => s.steer);
  if (!items?.length) return null;
  return (
    <ul aria-label="Messages waiting" className="px-3 pb-1.5 text-[12.5px]">
      {items.map((q) => (
        <li key={q.id} className="flex h-7 items-center gap-3">
          <span className="flex-none text-faint">Next</span>
          <button
            className="min-w-0 flex-1 truncate text-left text-muted hover:text-fg"
            title="Edit"
            onClick={() => {
              remove(sid, q.id);
              useCompose.getState().insert(q.text);
            }}
          >
            {q.text || q.attachments.map((a) => a.name).join(", ")}
          </button>
          {running === sid && !q.attachments.length && !q.text.startsWith("/") ? (
            <button
              className={link}
              title="Spark reads it before its next step"
              onClick={() => {
                remove(sid, q.id);
                steer(q.text);
              }}
            >
              Tell it now
            </button>
          ) : (
            !running && (
              <button
                className={link}
                onClick={() => {
                  remove(sid, q.id);
                  void useStore.getState().send(q.text, q.attachments);
                }}
              >
                Send
              </button>
            )
          )}
          <button onClick={() => remove(sid, q.id)} className="flex-none text-faint hover:text-fg" aria-label="Remove">
            <IconX size={12} />
          </button>
        </li>
      ))}
    </ul>
  );
}

function AsideCard({ sid }: { sid: string }) {
  const { aside, close } = useAside();
  if (!aside || aside.sid !== sid) return null;
  return (
    <section aria-label="On the side" className="step-in glass mb-2 rounded-xl border border-line-strong bg-panel text-[13px]">
      <header className="flex items-start gap-3 px-4 pb-1 pt-3">
        <span className="min-w-0 flex-1 text-muted">{aside.question}</span>
        <button onClick={close} className="flex-none pt-0.5 text-faint hover:text-fg" aria-label="Close">
          <IconX size={13} />
        </button>
      </header>
      <div className={cx("max-h-[38vh] overflow-y-auto px-4 pb-3", aside.status === "failed" && "text-bad")}>
        {aside.text ? <Markdown text={aside.text} streaming={aside.status === "asking"} /> : <span className="shimmer text-faint">Thinking</span>}
      </div>
    </section>
  );
}

function Rewound({ sid }: { sid: string }) {
  const undone = useCheckpoints((s) => s.undone[sid]);
  const redo = useStore((s) => s.redo);
  const set = useCheckpoints.setState;
  if (!undone) return null;
  return (
    <div className="flex items-center gap-3 px-3 pb-1.5 text-[12.5px] text-faint">
      <IconUndo size={12} className="flex-none" />
      {undone.chat ? "Back to before that message." : "Files put back."}
      <button className={link} onClick={() => void redo()}>
        Redo
      </button>
      <button onClick={() => set((s) => ({ undone: { ...s.undone, [sid]: undefined } }))} className="ml-auto text-faint hover:text-fg" aria-label="Dismiss">
        <IconX size={12} />
      </button>
    </div>
  );
}

/** files and folders after an @ */
export function MentionMenu({ items, index, onPick, onHover }: { items: string[]; index: number; onPick: (path: string) => void; onHover: (i: number) => void }) {
  return (
    <PopoverPanel open autoFocus={false} role="listbox" className="slash-menu bottom-full left-2 mb-2 w-[min(460px,calc(100%-1rem))] p-1.5">
      <div className="max-h-[300px] overflow-y-auto">
        {items.map((p, i) => {
          const dir = p.endsWith("/");
          const cut = p.slice(0, dir ? -1 : undefined).lastIndexOf("/") + 1;
          return (
            <button
              key={p}
              role="option"
              aria-selected={i === index}
              onMouseDown={(e) => {
                e.preventDefault(); // keep focus in the textarea
                onPick(p);
              }}
              onMouseEnter={() => onHover(i)}
              className="slash-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12.5px]"
            >
              {dir ? <IconFolder size={13} className="flex-none text-faint" /> : <IconFile size={13} className="flex-none text-faint" />}
              <span className="flex-none truncate text-fg">{p.slice(cut)}</span>
              <span className="min-w-0 flex-1 truncate text-right text-[11.5px] text-faint">{p.slice(0, cut)}</span>
            </button>
          );
        })}
      </div>
    </PopoverPanel>
  );
}
