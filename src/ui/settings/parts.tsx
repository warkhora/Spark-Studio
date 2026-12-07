/* Rows the Settings tabs share. */

import { useEffect, useState, type ReactNode } from "react";
import { cx, inputCls } from "../primitives";

export function Row({ title, desc, children }: { title: string; desc: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6 border-b border-line pb-5 last:border-0">
      <div className="max-w-md">
        <div className="text-[13.5px] font-medium">{title}</div>
        <div className="mt-0.5 text-[12px] text-faint">{desc}</div>
      </div>
      <div className="flex-none">{children}</div>
    </div>
  );
}

/** a number the user types; empty = null. Saved when they leave the field. */
export function NumberInput({ label, value, onCommit, placeholder, prefix, suffix, disabled }: { label: string; value: number | null; onCommit: (v: number | null) => void; placeholder?: string; prefix?: string; suffix?: string; disabled?: boolean }) {
  const shown = value == null ? "" : String(value);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const commit = () => {
    const t = draft.trim().replace(",", ".").replace(/^\$/, "");
    if (!t) return value != null && onCommit(null);
    const n = Number(t);
    if (!Number.isFinite(n) || n <= 0) return setDraft(shown);
    if (n !== value) onCommit(Math.round(n * 10000) / 10000);
  };
  return (
    <div className="relative w-32">
      {prefix && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-dim">{prefix}</span>}
      <input
        inputMode="decimal"
        value={draft}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className={cx(inputCls, prefix && "pl-6", suffix && "pr-12", "tabular-nums disabled:opacity-50")}
        aria-label={label}
      />
      {suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12px] text-dim">{suffix}</span>}
    </div>
  );
}
