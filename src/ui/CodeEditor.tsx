import { useEffect, useRef, useState } from "react";

const LINE = 19.8;

/** plain code editor with line numbers; `line` scrolls it there */
export function CodeEditor({ value, onChange, line }: { value: string; onChange: (v: string) => void; line?: number | null }) {
  const box = useRef<HTMLDivElement>(null);
  const lines = value.split("\n").length;
  useEffect(() => {
    if (line && box.current) box.current.scrollTop = Math.max(0, (line - 4) * LINE);
  }, [line]);
  return (
    <div ref={box} className="flex min-h-0 flex-1 overflow-auto bg-bg font-mono text-[12px] leading-[1.65]">
      <div className="select-none py-3 pl-3 pr-3 text-right text-dim" aria-hidden>
        {Array.from({ length: lines }, (_, i) => (
          <div key={i} className={i + 1 === line ? "text-fg" : undefined}>
            {i + 1}
          </div>
        ))}
      </div>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
        wrap="off"
        aria-label="Source code"
        className="min-h-full flex-1 resize-none bg-transparent py-3 pr-4 text-code outline-none"
        style={{ height: `${lines * LINE + 24}px` }}
      />
    </div>
  );
}

/** what you type, saved after a short pause; edits made elsewhere show up unless you're mid-sentence */
export function useCodeDraft(saved: string, save: (v: string) => void, ms = 350): [string, (v: string) => void] {
  const [draft, setDraft] = useState<string | null>(null);
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    if (draft === null) return;
    const t = window.setTimeout(() => {
      saveRef.current(draft);
      setDraft(null);
    }, ms);
    return () => window.clearTimeout(t);
  }, [draft, ms]);
  return [draft ?? saved, setDraft];
}
