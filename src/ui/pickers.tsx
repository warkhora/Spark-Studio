/* Spark-styled replacements for the OS widgets: <Select> (instead of native
   <select> / <datalist>), <GlassDropdown> (a drop-in for <select> with <option>
   children) and <ColorPicker> (instead of <input type="color">).
   Both render a Liquid Glass popover in a portal, so scrolling containers
   (Settings, the SparkBuddy drawer, side panels) never clip them. Keyboard:
   ArrowUp/ArrowDown/Home/End move, Enter picks, Escape closes (without also
   closing the modal underneath), click-outside closes. */

import { Children, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { hexToRgb, hsvToRgb, isHex, normHex, rgbToHex, rgbToHsv } from "@/core/theme";
import { IconCheck, IconChevronDown, IconSearch } from "./icons";
import { cx, usePresence } from "./primitives";

/* ---------------- anchored portal popover ---------------- */

interface AnchorOpts {
  /** panel width; "trigger" = match the trigger */
  width?: number | "trigger";
  maxHeight?: number;
  align?: "start" | "end";
}

/** fixed-position style that keeps a portal panel attached to its trigger (flips above when needed) */
function useAnchoredStyle(open: boolean, anchor: RefObject<HTMLElement | null>, opts: AnchorOpts): CSSProperties | null {
  const [style, setStyle] = useState<CSSProperties | null>(null);
  const { width = "trigger", maxHeight = 320, align = "start" } = opts;
  const place = useCallback(() => {
    const el = anchor.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const w = width === "trigger" ? Math.max(r.width, 180) : width;
    const below = window.innerHeight - r.bottom - 10;
    const above = r.top - 10;
    const up = below < Math.min(maxHeight, 240) && above > below;
    const left = Math.max(8, Math.min(align === "end" ? r.right - w : r.left, window.innerWidth - w - 8));
    setStyle({
      position: "fixed",
      left,
      width: w,
      maxHeight: Math.max(140, Math.min(maxHeight, up ? above : below)),
      ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }),
      transformOrigin: up ? "bottom left" : "top left",
    });
  }, [anchor, width, maxHeight, align]);
  useLayoutEffect(() => {
    if (!open) return;
    place();
    let raf = 0;
    const onMove = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(place);
    };
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open, place]);
  return style;
}

/** outside-click + Escape for a trigger/portal pair. Escape is caught in the capture
    phase and stopped, so a Settings modal underneath stays open. */
function usePortalDismiss(open: boolean, refs: RefObject<HTMLElement | null>[], close: (refocus: boolean) => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) => refs.some((r) => r.current?.contains(t as Node));
    const onDown = (e: MouseEvent) => !inside(e.target) && closeRef.current(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        closeRef.current(true);
      } else if (e.key === "Tab" && inside(e.target)) closeRef.current(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
    // refs are stable objects
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

function PortalPanel({
  open,
  style,
  panelRef,
  className,
  children,
  role,
  id,
  label,
}: {
  open: boolean;
  style: CSSProperties | null;
  panelRef: RefObject<HTMLDivElement | null>;
  className?: string;
  children: ReactNode;
  role?: string;
  id?: string;
  label?: string;
}) {
  const { mounted, state } = usePresence(open, 170);
  if (!mounted || !style) return null;
  return createPortal(
    <div
      ref={panelRef}
      id={id}
      role={role}
      aria-label={label}
      data-state={state}
      style={{ ...style, zIndex: 80 }}
      className={cx("pop-panel glass flex flex-col overflow-hidden border border-line-strong bg-panel shadow-2xl", className)}
    >
      {children}
    </div>,
    document.body
  );
}

/* ---------------- Select ---------------- */

export interface SelectOption<T extends string = string> {
  value: T;
  label: ReactNode;
  /** plain text for search and screen readers (defaults to label when it's a string) */
  text?: string;
  hint?: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
  /** a heading above the first option of each group (like <optgroup>) */
  group?: string;
}

const textOf = <T extends string>(o: SelectOption<T>) => o.text ?? (typeof o.label === "string" ? o.label : String(o.value));

export function Select<T extends string>({
  value,
  options,
  onChange,
  placeholder = "Select…",
  size = "md",
  className,
  ariaLabel,
  searchable,
  allowCustom,
  customLabel = (v: string) => `Use “${v}”`,
  disabled,
  width = "trigger",
  align = "start",
  footer,
  bare,
  title,
  id,
  style: triggerStyle,
  onOpenChange,
}: {
  value: T | "";
  options: SelectOption<T>[];
  onChange: (v: T) => void;
  placeholder?: string;
  size?: "sm" | "md";
  className?: string;
  ariaLabel?: string;
  /** a search box at the top of the list */
  searchable?: boolean;
  /** with searchable: offer the typed text as a value (e.g. a custom model id) */
  allowCustom?: boolean;
  customLabel?: (v: string) => string;
  disabled?: boolean;
  width?: number | "trigger";
  align?: "start" | "end";
  footer?: ReactNode;
  /** the trigger takes only `className` (plus layout), for places with their own control look */
  bare?: boolean;
  title?: string;
  id?: string;
  style?: CSSProperties;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const openChange = useRef(onOpenChange);
  openChange.current = onOpenChange;
  useEffect(() => openChange.current?.(open), [open]);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const style = useAnchoredStyle(open, triggerRef, { width, align, maxHeight: 340 });

  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? options.filter((o) => textOf(o).toLowerCase().includes(n) || String(o.value).toLowerCase().includes(n)) : options;
  }, [options, q]);
  const custom = allowCustom && q.trim() && !options.some((o) => o.value === q.trim()) ? q.trim() : null;
  // rows the keyboard walks: [custom?, ...filtered]
  const rows: { value: string; disabled?: boolean }[] = useMemo(() => [...(custom ? [{ value: custom }] : []), ...filtered], [custom, filtered]);

  const current = options.find((o) => o.value === value);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    setQ("");
    if (refocus) triggerRef.current?.focus();
  }, []);
  usePortalDismiss(open, [triggerRef, panelRef], close);

  const openMenu = () => {
    if (disabled) return;
    const i = options.findIndex((o) => o.value === value);
    setActive(Math.max(0, i));
    setOpen(true);
  };

  // focus: the search box, or the list itself so arrows work right away
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => {
      const input = panelRef.current?.querySelector<HTMLInputElement>("input");
      (input ?? listRef.current)?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(t);
  }, [open, style == null]);

  // keep the highlighted row in view
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  useEffect(() => setActive(0), [q]);

  const pick = (v: string) => {
    onChange(v as T);
    close(true);
  };

  const move = (d: number) => {
    if (!rows.length) return;
    let i = active;
    for (let n = 0; n < rows.length; n++) {
      i = (i + d + rows.length) % rows.length;
      if (!rows[i].disabled) break;
    }
    setActive(i);
  };

  const onListKey = (e: ReactKeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(rows.length - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const r = rows[active];
      if (r && !r.disabled) pick(r.value);
    }
  };

  const optId = (i: number) => `${listId}-o${i}`;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        title={title}
        id={id}
        style={triggerStyle}
        onClick={() => (open ? close(false) : openMenu())}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            openMenu();
          }
        }}
        className={
          bare
            ? cx("glass-dd", className)
            : cx(
                "spark-select flex w-full min-w-0 items-center gap-2 rounded-lg border border-line-strong bg-bg text-left text-fg outline-none transition-colors hover:border-tint/25 focus-visible:border-tint/40 disabled:cursor-not-allowed disabled:opacity-50",
                size === "sm" ? "h-8 px-2.5 text-[12px]" : "h-9 px-3 text-[13px]",
                open && "border-tint/30",
                className
              )
        }
      >
        {current?.icon && <span className="flex-none">{current.icon}</span>}
        <span className={cx("min-w-0 flex-1 truncate", !current && !value && "text-dim")}>{current ? current.label : value || placeholder}</span>
        <IconChevronDown size={12} className={cx("flex-none text-faint transition-transform duration-200", open && "rotate-180")} />
      </button>
      <PortalPanel open={open} style={style} panelRef={panelRef} label={ariaLabel}>
        {searchable && (
          <div className="flex flex-none items-center gap-2 border-b border-line px-3">
            <IconSearch size={13} className="text-faint" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={onListKey}
              placeholder={allowCustom ? "Search or type a value…" : "Search…"}
              aria-controls={listId}
              aria-activedescendant={rows.length ? optId(active) : undefined}
              className="h-9 min-w-0 flex-1 bg-transparent text-[12.5px] text-fg outline-none placeholder:text-dim"
            />
          </div>
        )}
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-label={ariaLabel}
          aria-activedescendant={rows.length ? optId(active) : undefined}
          onKeyDown={onListKey}
          className="min-h-0 flex-1 overflow-y-auto p-1.5 outline-none"
        >
          {custom && (
            <SelectRow id={optId(0)} row={0} active={active === 0} selected={false} onHover={() => setActive(0)} onPick={() => pick(custom)} label={customLabel(custom)} hint="custom value" />
          )}
          {filtered.map((o, i) => {
            const row = i + (custom ? 1 : 0);
            const heading = o.group && o.group !== filtered[i - 1]?.group ? o.group : null;
            return (
              <div key={o.value} role="presentation">
              {heading && (
                <div role="presentation" className="px-2.5 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-faint">
                  {heading}
                </div>
              )}
              <SelectRow
                id={optId(row)}
                row={row}
                active={active === row}
                selected={o.value === value}
                disabled={o.disabled}
                onHover={() => setActive(row)}
                onPick={() => pick(o.value)}
                label={o.label}
                hint={o.hint}
                icon={o.icon}
              />
              </div>
            );
          })}
          {!rows.length && <div className="px-3 py-5 text-center text-[12px] text-faint">{q ? "No matches." : "Nothing to choose from."}</div>}
        </div>
        {footer && <div className="flex-none border-t border-line">{footer}</div>}
      </PortalPanel>
    </>
  );
}

function SelectRow({
  id,
  row,
  active,
  selected,
  disabled,
  onHover,
  onPick,
  label,
  hint,
  icon,
}: {
  id: string;
  row: number;
  active: boolean;
  selected: boolean;
  disabled?: boolean;
  onHover: () => void;
  onPick: () => void;
  label: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      aria-disabled={disabled || undefined}
      data-row={row}
      data-active={active}
      onMouseMove={onHover}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => !disabled && onPick()}
      className={cx("flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 transition-colors", disabled && "cursor-not-allowed opacity-45")}
    >
      {icon && <span className="flex-none">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] text-fg">{label}</span>
        {hint && <span className="block truncate text-[11px] text-faint">{hint}</span>}
      </span>
      {selected && <IconCheck size={13} className="flex-none text-fg" />}
    </div>
  );
}

/* ---------------- GlassDropdown: a drop-in for <select> ---------------- */

type OptionProps = { value?: string | number; children?: ReactNode; disabled?: boolean; label?: string };

/** <option> and <optgroup> children (in fragments and arrays too) as Select options */
function optionsOf(children: ReactNode, group?: string): SelectOption[] {
  const out: SelectOption[] = [];
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    const el = c as ReactElement<OptionProps & { children?: ReactNode }>;
    if (el.type === "optgroup") out.push(...optionsOf(el.props.children, el.props.label));
    else if (el.type === "option") {
      const label = el.props.children;
      const text = Children.toArray(label).filter((x) => typeof x === "string" || typeof x === "number").join("");
      out.push({ value: String(el.props.value ?? text), label, text: text || undefined, disabled: el.props.disabled, group });
    } else if (el.props && "children" in el.props) out.push(...optionsOf(el.props.children, group));
  });
  return out;
}

/** what a native onChange handler reads */
export interface GlassChangeEvent {
  target: { value: string };
  currentTarget: { value: string };
}

/**
 * The Liquid Glass dropdown, written like a native <select>: `value`, `onChange(e)` with
 * e.target.value, and <option>/<optgroup> children. The OS menu never appears.
 */
export function GlassDropdown({
  value,
  onChange,
  children,
  className,
  disabled,
  title,
  id,
  style,
  searchable,
  width,
  onOpenChange,
  "aria-label": ariaLabel,
}: {
  value: string | number | undefined | null;
  onChange?: (e: GlassChangeEvent) => void;
  children?: ReactNode;
  className?: string;
  disabled?: boolean;
  title?: string;
  id?: string;
  style?: CSSProperties;
  searchable?: boolean;
  width?: number | "trigger";
  onOpenChange?: (open: boolean) => void;
  "aria-label"?: string;
}) {
  const options = optionsOf(children);
  const v = value == null ? "" : String(value);
  return (
    <Select
      bare
      value={v}
      options={options}
      onChange={(next) => onChange?.({ target: { value: next }, currentTarget: { value: next } })}
      className={className}
      disabled={disabled}
      title={title}
      id={id}
      style={style}
      ariaLabel={ariaLabel ?? title}
      searchable={searchable ?? options.length > 14}
      width={width ?? "trigger"}
      onOpenChange={onOpenChange}
    />
  );
}

/* ---------------- ColorPicker ---------------- */

const PRESETS = ["#0b0b12", "#1b1430", "#2b1d4a", "#0f2b3a", "#12352a", "#3a1a2a", "#5a3420", "#f5b544", "#7dd3fc", "#f472d0", "#e8ecf4", "#fdf6ec"];

export function ColorPicker({ value, onChange, label }: { value: string; onChange: (hex: string) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const style = useAnchoredStyle(open, triggerRef, { width: 236, maxHeight: 360 });
  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }, []);
  usePortalDismiss(open, [triggerRef, panelRef], close);

  // HSV is the picker's own state, so dragging to grey/black doesn't lose the hue
  const [hsv, setHsv] = useState(() => rgbToHsv(hexToRgb(value)));
  const lastEmitted = useRef(normHex(value));
  useEffect(() => {
    if (normHex(value) !== lastEmitted.current) {
      lastEmitted.current = normHex(value);
      setHsv(rgbToHsv(hexToRgb(value)));
    }
  }, [value]);
  const emit = (h: number, s: number, v: number) => {
    setHsv([h, s, v]);
    const hex = rgbToHex(hsvToRgb(h, s, v));
    lastEmitted.current = hex;
    onChange(hex);
  };
  const [hexDraft, setHexDraft] = useState(normHex(value));
  useEffect(() => setHexDraft(normHex(value)), [value]);

  const drag = (el: HTMLElement, e: React.PointerEvent, fn: (x: number, y: number) => void) => {
    const r = el.getBoundingClientRect();
    const at = (ev: { clientX: number; clientY: number }) => fn(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)));
    el.setPointerCapture(e.pointerId);
    at(e);
    const mv = (ev: PointerEvent) => at(ev);
    const up = () => {
      el.removeEventListener("pointermove", mv);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", up);
  };

  const [h, s, v] = hsv;
  const hue = rgbToHex(hsvToRgb(h, 1, 1));
  const nudge = (e: ReactKeyboardEvent, axis: "sv" | "h") => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const k = e.key;
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(k)) return;
    e.preventDefault();
    if (axis === "h") emit((h + (k === "ArrowRight" || k === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 20 : 4) + 360) % 360, s, v);
    else if (k === "ArrowLeft" || k === "ArrowRight") emit(h, Math.min(1, Math.max(0, s + (k === "ArrowRight" ? step : -step))), v);
    else emit(h, s, Math.min(1, Math.max(0, v + (k === "ArrowUp" ? step : -step))));
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: ${normHex(value)}`}
        className={cx("flex h-9 w-full items-center gap-2 rounded-lg border border-line-strong bg-bg px-2 text-left transition-colors hover:border-tint/25", open && "border-tint/30")}
      >
        <span className="size-5 flex-none rounded-md border border-line-strong" style={{ background: normHex(value) }} />
        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] uppercase text-muted">{normHex(value)}</span>
      </button>
      <PortalPanel open={open} style={style} panelRef={panelRef} role="dialog" label={`${label} colour`} className="gap-2.5 p-2.5">
        <div
          className="cp-sv relative h-36 flex-none cursor-crosshair rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-tint/40"
          style={{ backgroundColor: hue }}
          tabIndex={0}
          role="slider"
          aria-label="Saturation and brightness"
          aria-valuetext={`saturation ${Math.round(s * 100)}%, brightness ${Math.round(v * 100)}%`}
          onPointerDown={(e) => drag(e.currentTarget, e, (x, y) => emit(h, x, 1 - y))}
          onKeyDown={(e) => nudge(e, "sv")}
        >
          <span className="cp-thumb pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${s * 100}%`, top: `${(1 - v) * 100}%`, background: normHex(value) }} />
        </div>
        <div
          className="cp-hue relative h-3 flex-none cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-tint/40"
          tabIndex={0}
          role="slider"
          aria-label="Hue"
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={Math.round(h)}
          onPointerDown={(e) => drag(e.currentTarget, e, (x) => emit(x * 360, s, v))}
          onKeyDown={(e) => nudge(e, "h")}
        >
          <span className="cp-thumb pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${(h / 360) * 100}%`, background: hue }} />
        </div>
        <div className="grid flex-none grid-cols-6 gap-1.5">
          {PRESETS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => {
                const [hh, ss, vv] = rgbToHsv(hexToRgb(c));
                emit(hh, ss, vv);
              }}
              className="h-5 rounded-md border border-line-strong transition-transform hover:scale-110"
              style={{ background: c }}
              aria-label={`Use ${c}`}
              title={c}
            />
          ))}
        </div>
        <input
          value={hexDraft}
          onChange={(e) => {
            setHexDraft(e.target.value);
            if (isHex(e.target.value)) {
              const [hh, ss, vv] = rgbToHsv(hexToRgb(e.target.value));
              emit(hh, ss, vv);
            }
          }}
          onKeyDown={(e) => e.key === "Enter" && close(true)}
          spellCheck={false}
          aria-label="Hex colour"
          className="h-8 flex-none rounded-lg border border-line-strong bg-bg px-2.5 font-mono text-[12px] uppercase text-fg outline-none focus:border-tint/30"
        />
      </PortalPanel>
    </>
  );
}
