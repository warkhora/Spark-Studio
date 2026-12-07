import clsx from "clsx";
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type ReactNode, type Ref, type RefObject } from "react";
import { createPortal } from "react-dom";
import { IconX } from "./icons";
import { motionMs } from "./motion";

export const cx = clsx;

/* ---------------- motion helpers ----------------
   One easing for the whole app (spring-like ease-out, 200–280ms). Exits are
   animated too: usePresence keeps an element mounted while it plays out. */

export const MOTION_MS = 240;

/** keeps a closing element mounted for `ms` so its exit animation can run */
export function usePresence(open: boolean, ms = MOTION_MS): { mounted: boolean; state: "open" | "closing" } {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    const t = window.setTimeout(() => setMounted(false), motionMs(ms));
    return () => window.clearTimeout(t);
  }, [open, ms]);
  return { mounted: open || mounted, state: open ? "open" : "closing" };
}

/** close a popover on outside mousedown or Escape */
export function useDismiss(open: boolean, ref: RefObject<HTMLElement | null>, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && closeRef.current();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, ref]);
}

/** focusable rows of a popover menu, in DOM order */
function menuItems(el: HTMLElement): HTMLElement[] {
  return [...el.querySelectorAll<HTMLElement>('button:not([disabled]), [role="option"], [role="menuitem"], [role="menuitemradio"]')].filter(
    (x, i, all) => all.indexOf(x) === i && x.offsetParent !== null && !x.closest("[inert]")
  );
}

/** animated popover surface (positioned by the caller's classes, e.g. "bottom-10 left-0 w-64").
    Keyboard: focus moves into the menu on open (the checked row first), ArrowUp/ArrowDown/Home/End
    move between rows, Enter activates, and closing returns focus to the trigger. */
export function PopoverPanel({
  open,
  className,
  children,
  origin = "bottom left",
  role,
  autoFocus = true,
}: {
  open: boolean;
  className?: string;
  children: ReactNode;
  origin?: string;
  role?: string;
  /** false for menus driven from a text field (the / menu) */
  autoFocus?: boolean;
}) {
  const { mounted, state } = usePresence(open, 180);
  const ref = useRef<HTMLDivElement>(null);
  const prev = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open || !autoFocus) return;
    prev.current = document.activeElement as HTMLElement | null;
    const t = window.setTimeout(() => {
      const el = ref.current;
      if (!el || el.contains(document.activeElement)) return; // e.g. an autofocused search box
      const items = menuItems(el);
      (items.find((i) => i.getAttribute("aria-checked") === "true" || i.getAttribute("aria-selected") === "true") ?? items[0])?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(t);
  }, [open, autoFocus]);
  useEffect(() => {
    if (open || !autoFocus) return;
    if (ref.current?.contains(document.activeElement)) prev.current?.focus?.({ preventScroll: true });
  }, [open, autoFocus]);
  if (!mounted) return null;
  return (
    <div
      ref={ref}
      role={role}
      data-state={state}
      style={{ transformOrigin: origin } as CSSProperties}
      onKeyDown={(e) => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) || !ref.current) return;
        const items = menuItems(ref.current);
        if (!items.length) return;
        e.preventDefault();
        const i = items.indexOf(document.activeElement as HTMLElement);
        const n = items.length;
        const next = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : e.key === "ArrowDown" ? (i < 0 ? 0 : (i + 1) % n) : i < 0 ? n - 1 : (i - 1 + n) % n;
        items[next].focus({ preventScroll: false });
      }}
      className={cx("pop-panel glass absolute z-40 border border-line-strong bg-panel shadow-2xl", className)}
    >
      {children}
    </div>
  );
}

type BtnVariant = "primary" | "ghost" | "outline" | "danger" | "danger-solid";

export function Button({
  variant = "outline",
  size = "md",
  className,
  ref,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: "sm" | "md"; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button
      ref={ref}
      {...rest}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:opacity-40 disabled:pointer-events-none select-none",
        size === "sm" ? "h-7 px-2.5 text-[12px]" : "h-8.5 px-3.5 text-[13px]",
        variant === "primary" && "bg-fg text-bg hover:opacity-90",
        variant === "ghost" && "text-muted hover:text-fg hover:bg-hover",
        variant === "outline" && "border border-line-strong text-fg hover:bg-hover",
        variant === "danger" && "border border-bad/30 text-bad hover:bg-bad/10",
        variant === "danger-solid" && "bg-[#dc2626] text-white hover:bg-[#b91c1c]",
        className
      )}
    />
  );
}

export function IconButton({ className, active, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      {...rest}
      className={cx(
        "inline-grid place-items-center size-8 rounded-lg text-muted transition-colors hover:text-fg hover:bg-hover disabled:opacity-40",
        active && "text-fg bg-hover",
        className
      )}
    />
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx("relative h-[18px] w-8 rounded-full transition-colors flex-none disabled:opacity-45", checked ? "bg-fg" : "bg-tint/12")}
    >
      <span className={cx("absolute left-[3px] top-[3px] size-3 rounded-full transition-[transform,background-color] duration-300 [transition-timing-function:var(--ease-spring)]", checked ? "translate-x-3.5 bg-bg" : "bg-muted")} />
    </button>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  width = "max-w-3xl",
  panelClassName,
  bodyClassName,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  width?: string;
  /** overrides the panel's size classes (e.g. a fixed width × height) */
  panelClassName?: string;
  bodyClassName?: string;
}) {
  const { mounted, state } = usePresence(open);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!mounted) return null;
  return createPortal(
    <div data-state={state} className="modal-root fixed inset-0 z-50 grid place-items-center p-4 sm:p-8" role="dialog" aria-modal="true" aria-label={title}>
      {/* localized blur: dims + blurs what's behind, without muddy transparency on the panel itself */}
      {/* one flat dim layer: no backdrop-filter, so opening and animating the panel never re-blurs the page */}
      <div className="modal-backdrop absolute inset-0" onClick={onClose} />
      <div
        className={cx(
          "modal-panel relative flex w-full flex-col border border-line-strong bg-panel shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)]",
          panelClassName ?? cx("max-h-[min(86vh,820px)]", width)
        )}
      >
        <header className="flex flex-none items-start justify-between gap-4 px-6 pt-5 pb-4 border-b border-line">
          <div>
            <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
            {subtitle && <p className="text-[12.5px] text-faint mt-0.5">{subtitle}</p>}
          </div>
          <IconButton onClick={onClose} aria-label="Close">
            <IconX />
          </IconButton>
        </header>
        <div className={cx("min-h-0 flex-1 overflow-y-auto", bodyClassName)}>{children}</div>
      </div>
    </div>,
    document.body
  );
}

/** small animated confirmation dialog (destructive actions) */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { mounted, state } = usePresence(open);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    const k = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onCancel]);
  if (!mounted) return null;
  return createPortal(
    <div data-state={state} className="modal-root fixed inset-0 z-[70] grid place-items-center p-4" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-body">
      <div className="modal-backdrop absolute inset-0" onClick={onCancel} />
      <div className="modal-panel relative w-full max-w-[420px] border border-line-strong bg-panel p-6 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)]">
        <h2 id="confirm-title" className="text-[16px] font-semibold tracking-tight">
          {title}
        </h2>
        <p id="confirm-body" className="mt-2 text-[13.5px] leading-relaxed text-muted">
          {body}
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <Button ref={cancelRef} variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="danger-solid" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[12px] font-medium text-muted mb-1.5">{label}</span>
      {children}
      {hint && <span className="block text-[11.5px] text-faint mt-1.5">{hint}</span>}
    </label>
  );
}

/**
 * A text input that keeps its own draft and commits it to the store after a short
 * pause (and on blur/Enter/unmount), so typing never re-renders the whole app.
 */
export function DraftInput({
  value,
  onCommit,
  delay = 280,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "defaultValue"> & { value: string; onCommit: (v: string) => void; delay?: number }) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  const timer = useRef<number | null>(null);
  const pending = useRef<string | null>(null);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  const flush = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
    if (pending.current != null) {
      const v = pending.current;
      pending.current = null;
      commitRef.current(v);
    }
  };
  // follow outside changes while the user isn't typing here
  useEffect(() => {
    if (!focused.current && pending.current == null) setDraft(value);
  }, [value]);
  useEffect(() => flush, []);
  return (
    <input
      {...rest}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        pending.current = e.target.value;
        if (timer.current != null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(flush, delay);
      }}
      onFocus={(e) => {
        focused.current = true;
        rest.onFocus?.(e);
      }}
      onBlur={(e) => {
        focused.current = false;
        flush();
        rest.onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") flush();
        rest.onKeyDown?.(e);
      }}
    />
  );
}

/** DraftInput's multi-line sibling: commits after a pause, on blur, and on unmount */
export function DraftTextarea({
  value,
  onCommit,
  delay = 400,
  ...rest
}: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange" | "defaultValue"> & { value: string; onCommit: (v: string) => void; delay?: number }) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  const timer = useRef<number | null>(null);
  const pending = useRef<string | null>(null);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  const flush = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
    if (pending.current != null) {
      const v = pending.current;
      pending.current = null;
      commitRef.current(v);
    }
  };
  useEffect(() => {
    if (!focused.current && pending.current == null) setDraft(value);
  }, [value]);
  useEffect(() => flush, []);
  return (
    <textarea
      {...rest}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        pending.current = e.target.value;
        if (timer.current != null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(flush, delay);
      }}
      onFocus={(e) => {
        focused.current = true;
        rest.onFocus?.(e);
      }}
      onBlur={(e) => {
        focused.current = false;
        flush();
        rest.onBlur?.(e);
      }}
    />
  );
}

export const inputCls =
  "w-full h-9 rounded-lg bg-bg border border-line-strong px-3 text-[13px] text-fg placeholder:text-dim outline-none focus:border-tint/30 transition-colors";

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = "md",
}: {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (v: T) => void;
  size?: "sm" | "md";
}) {
  return (
    <div className="inline-flex p-0.5 rounded-lg border border-line bg-bg">
      {options.map((o) => (
        <button
          key={o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cx(
            "inline-flex items-center gap-1.5 rounded-md font-medium transition-colors",
            size === "sm" ? "h-6 px-2 text-[11.5px]" : "h-7 px-2.5 text-[12.5px]",
            value === o.value ? "bg-raised text-fg shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]" : "text-faint hover:text-muted"
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

export function formatDuration(ms: number): string {
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${String(s % 60).padStart(2, "0")}s`;
}
