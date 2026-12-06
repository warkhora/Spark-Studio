import { useEffect, useRef, useState, type ReactNode } from "react";
import { locate, setAttr, setStyle, setText } from "@/core/builder/sourceEdit";
import { useStore } from "@/state/store";
import { IconX } from "../icons";
import { Button, cx, IconButton, inputCls, usePresence } from "../primitives";
import { askSpark } from "./Builder";
import type { ElementInfo, FrameCommand } from "./frameScript";

type Tell = (c: FrameCommand) => void;
type Edit = (fn: (src: string, offset: number, jsx: boolean) => string | null) => boolean;

/** edits made in the inspector, newest last */
const undoStack: { sid: string; path: string; before: string; after: string }[] = [];

export function ElementPanel({ selected, tell, reload, onClose }: { selected: ElementInfo | null; tell: Tell; reload: () => void; onClose: () => void }) {
  const { mounted, state } = usePresence(!!selected, 200);
  const last = useRef<ElementInfo | null>(null);
  if (selected) last.current = selected;
  const [undoable, setUndoable] = useState(0);

  const edit = (src: string | null): Edit => (fn) => {
    const st = useStore.getState();
    const at = src ? locate(src, (p) => st.files[p]?.content) : null;
    if (!at) return false;
    const before = st.files[at.path].content;
    const after = fn(before, at.offset, at.jsx);
    if (after === null) return false;
    if (after === before) return true;
    undoStack.push({ sid: st.activeId, path: at.path, before, after });
    setUndoable((n) => n + 1);
    st.setFileContent(at.path, after);
    return true;
  };

  const undo = () => {
    const st = useStore.getState();
    const i = undoStack.map((u) => u.sid).lastIndexOf(st.activeId);
    if (i < 0) return;
    const [u] = undoStack.splice(i, 1);
    setUndoable((n) => n + 1);
    // the file moved on since: putting the old text back would lose that work
    if (st.files[u.path]?.content !== u.after) return st.toast(`${u.path} has changed since, so this can't be undone here.`, "info");
    st.setFileContent(u.path, u.before);
  };

  // text edited by double-clicking in the page
  useEffect(() => {
    const onText = (e: Event) => {
      const { src, text } = (e as CustomEvent<{ src: string; text: string }>).detail;
      if (!edit(src)((s, o, jsx) => setText(s, o, jsx, text))) {
        useStore.getState().toast("This text comes from code, so it can't be edited in place. Ask Spark to change it.", "info");
        reload();
      }
    };
    window.addEventListener("spark-builder-text", onText);
    return () => window.removeEventListener("spark-builder-text", onText);
  });

  if (!mounted || !last.current) return null;
  const el = last.current;
  const canUndo = undoable >= 0 && undoStack.some((u) => u.sid === useStore.getState().activeId);
  return (
    <aside data-state={state} aria-label="Edit element" className="drawer absolute inset-y-0 right-0 z-20 flex w-[272px] max-w-full flex-col border-l border-line-strong bg-panel shadow-[-24px_0_50px_-30px_rgba(0,0,0,0.6)]">
      <Panel key={`${el.src}|${el.path.join(".")}`} el={el} edit={edit(el.src)} tell={tell} reload={reload} onClose={onClose} onUndo={canUndo ? undo : null} />
    </aside>
  );
}

function Panel({ el, edit, tell, reload, onClose, onUndo }: { el: ElementInfo; edit: Edit; tell: Tell; reload: () => void; onClose: () => void; onUndo: (() => void) | null }) {
  const files = useStore((s) => s.files);
  const busy = useStore((s) => !!s.running);
  const [blocked, setBlocked] = useState(false);
  const [ask, setAsk] = useState("");
  const at = el.src ? locate(el.src, (p) => files[p]?.content) : null;

  const apply: Edit = (fn) => {
    const ok = edit(fn);
    setBlocked(!ok);
    // the page already shows what can't be saved
    if (!ok) reload();
    return ok;
  };
  const can = (fn: (src: string, offset: number, jsx: boolean) => string | null) => !!at && fn(files[at.path].content, at.offset, at.jsx) !== null;
  const style = (prop: string, value: string) => apply((s, o, jsx) => setStyle(s, o, jsx, prop, value));

  const submitAsk = () => {
    if (!ask.trim()) return;
    askSpark(`${ask.trim()}\n\nThis is about this element${at ? ` in ${at.path}, line ${at.line}` : ""}:\n\`\`\`html\n${el.html}\n\`\`\``);
    setAsk("");
  };

  return (
    <>
      <header className="flex h-11 flex-none items-center gap-1 border-b border-line pl-3.5 pr-1.5">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium">{el.crumbs[el.crumbs.length - 1]}</div>
          {at && (
            <div className="truncate font-mono text-[11px] text-faint">
              {at.path}:{at.line}
            </div>
          )}
        </div>
        {onUndo && (
          <Button size="sm" variant="ghost" onClick={onUndo}>
            Undo
          </Button>
        )}
        <IconButton onClick={onClose} aria-label="Close" className="size-7">
          <IconX size={14} />
        </IconButton>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        {el.crumbs.length > 1 && (
          <nav className="flex flex-wrap gap-x-1 gap-y-0.5 border-b border-line px-3.5 py-2 text-[11px]" aria-label="Parents of this element">
            {el.crumbs.slice(-4, -1).map((c, i, all) => (
              <span key={i} className="text-faint">
                <button onClick={() => tell({ cmd: "crumb", up: all.length - i })} className="hover:text-fg hover:underline" title="Select this parent">
                  {c}
                </button>{" "}
                ›
              </span>
            ))}
          </nav>
        )}

        <div className="border-b border-line p-3.5">
          <textarea
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (!busy) submitAsk();
              }
            }}
            rows={2}
            placeholder="Ask Spark to change this…"
            aria-label="Ask Spark to change this element"
            className={cx(inputCls, "h-auto resize-none py-2 text-[12.5px] leading-relaxed")}
          />
          {ask.trim() && (
            <Button size="sm" variant="primary" className="mt-2" disabled={busy} onClick={submitAsk}>
              {busy ? "Spark is working…" : "Send"}
            </Button>
          )}
          {(blocked || !at) && (
            <p className="mt-2 text-[12px] leading-relaxed text-warn">{at ? "That part is written in code, so it can't be changed here. Describe the change above instead." : "Spark can't tell where this element is in the code, so it can't be edited directly. Describe the change above instead."}</p>
          )}
        </div>

        {at && (
          <div className="space-y-4 p-3.5">
            {el.text !== null && can((s, o, jsx) => setText(s, o, jsx, "x")) && (
              <Row label="Text">
                <Draft multiline value={el.text} live={(v) => tell({ cmd: "text", value: v })} commit={(v) => apply((s, o, jsx) => setText(s, o, jsx, v))} />
              </Row>
            )}
            {el.href !== null && (
              <Row label="Link">
                <Draft value={el.href} commit={(v) => apply((s, o, jsx) => setAttr(s, o, jsx, "href", v))} />
              </Row>
            )}
            {el.image !== null && (
              <>
                <Row label="Image address">
                  <Draft value={el.image} commit={(v) => apply((s, o, jsx) => setAttr(s, o, jsx, "src", v))} />
                </Row>
                <Row label="Image description">
                  <Draft value={el.alt ?? ""} commit={(v) => apply((s, o, jsx) => setAttr(s, o, jsx, "alt", v))} />
                </Row>
              </>
            )}
            <div className="grid grid-cols-2 gap-x-3 gap-y-3">
              <Row label="Text color">
                <Colour value={el.styles.color} live={(v) => tell({ cmd: "style", prop: "color", value: v })} commit={(v) => style("color", v)} />
              </Row>
              <Row label="Background">
                <Colour value={el.styles["background-color"]} live={(v) => tell({ cmd: "style", prop: "background-color", value: v })} commit={(v) => style("background-color", v)} />
              </Row>
              {(
                [
                  ["font-size", "Text size"],
                  ["font-weight", "Weight"],
                  ["padding", "Inner space"],
                  ["margin", "Outer space"],
                  ["border-radius", "Corners"],
                  ["gap", "Gap"],
                  ["width", "Width"],
                  ["height", "Height"],
                ] as const
              ).map(([prop, label]) => (
                <Row key={prop} label={label}>
                  <Draft
                    value={el.styles[prop]}
                    live={(v) => CSS.supports(prop, unit(prop, v)) && tell({ cmd: "style", prop, value: unit(prop, v) })}
                    commit={(v) => style(prop, unit(prop, v))}
                  />
                </Row>
              ))}
            </div>
            <Row label="Alignment">
              <div className="flex rounded-lg border border-line p-0.5">
                {["left", "center", "right"].map((a) => {
                  const on = el.styles["text-align"] === a || (a === "left" && el.styles["text-align"] === "start");
                  return (
                    <button key={a} aria-pressed={on} onClick={() => style("text-align", a)} className={cx("h-6 flex-1 rounded-md text-[12px] capitalize", on ? "bg-raised text-fg" : "text-faint hover:text-muted")}>
                      {a}
                    </button>
                  );
                })}
              </div>
            </Row>
            {can((s, o, jsx) => setAttr(s, o, jsx, "class", "x")) && (
            <Row label="CSS classes">
              <Draft multiline mono value={el.classes} live={(v) => tell({ cmd: "class", value: v })} commit={(v) => apply((s, o, jsx) => setAttr(s, o, jsx, "class", v.trim() || null))} />
            </Row>
            )}
          </div>
        )}
      </div>
    </>
  );
}

/** "18" means 18px; weights and ratios stay as they are */
const unit = (prop: string, v: string) => {
  const t = v.trim();
  return prop !== "font-weight" && /^-?\d+(\.\d+)?$/.test(t) && t !== "0" ? `${t}px` : t;
};

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[11.5px] text-faint">{label}</span>
      {children}
    </label>
  );
}

/** shows the change as you type, saves it to the source on Enter or when you leave the field */
function Draft({ value, commit, live, multiline, mono }: { value: string; commit: (v: string) => unknown; live?: (v: string) => unknown; multiline?: boolean; mono?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  // the page reported a new value
  useEffect(() => setDraft(null), [value]);
  const save = () => {
    if (draft !== null && draft !== value) commit(draft);
    else setDraft(null);
  };
  const props = {
    value: draft ?? value,
    spellCheck: false,
    onBlur: save,
    onChange: (e: { target: { value: string } }) => {
      setDraft(e.target.value);
      live?.(e.target.value);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        save();
      } else if (e.key === "Escape") {
        setDraft(null);
        live?.(value);
      }
    },
  };
  const cls = cx(inputCls, "px-2.5 text-[12.5px]", mono && "font-mono text-[11.5px]");
  return multiline ? <textarea {...props} rows={Math.min(5, Math.max(2, Math.ceil((draft ?? value).length / 32)))} className={cx(cls, "h-auto resize-none py-1.5 leading-relaxed")} /> : <input {...props} className={cx(cls, "h-8")} />;
}

const hex = (css: string): string => {
  const m = /rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?/.exec(css);
  if (!m) return /^#[0-9a-f]{6}$/i.test(css) ? css : "#000000";
  return `#${[m[1], m[2], m[3]].map((n) => Math.round(Number(n)).toString(16).padStart(2, "0")).join("")}`;
};
const clear = (css: string) => css === "transparent" || /rgba\(.*,\s*0\)$/.test(css);

function Colour({ value, live, commit }: { value: string; live: (v: string) => void; commit: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commitRef = useRef(commit);
  commitRef.current = commit;
  useEffect(() => setDraft(null), [value]);
  // dragging in the colour picker: save once it settles
  useEffect(() => {
    if (draft === null) return;
    const t = window.setTimeout(() => commitRef.current(draft), 450);
    return () => window.clearTimeout(t);
  }, [draft]);
  const shown = draft ?? hex(value);
  return (
    <span className="flex h-8 items-center gap-2 rounded-lg border border-line-strong bg-bg px-1.5">
      <input
        type="color"
        value={shown}
        onChange={(e) => {
          setDraft(e.target.value);
          live(e.target.value);
        }}
        className="size-5 flex-none cursor-pointer appearance-none rounded border-0 bg-transparent p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded [&::-webkit-color-swatch]:border-line-strong"
      />
      <span className="truncate font-mono text-[11.5px] text-muted">{draft === null && clear(value) ? "none" : shown}</span>
    </span>
  );
}
