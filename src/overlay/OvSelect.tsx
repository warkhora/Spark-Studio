/* The overlay's Liquid Glass dropdown. Written like a native <select> (value, onChange(e),
   <option>/<optgroup> children), but the list is drawn by the overlay itself, below the glass,
   so the OS menu never appears. The overlay window is only as tall as the glass, so while a
   list is open it asks the window to grow (see `onNeed`) and gives the room back on close. */

import { Children, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface Opt {
  value: string;
  label: ReactNode;
  group?: string;
  disabled?: boolean;
}

type OptionProps = { value?: string | number; children?: ReactNode; disabled?: boolean; label?: string };

function optionsOf(children: ReactNode, group?: string): Opt[] {
  const out: Opt[] = [];
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    const el = c as ReactElement<OptionProps>;
    if (el.type === "optgroup") out.push(...optionsOf(el.props.children, el.props.label));
    else if (el.type === "option") out.push({ value: String(el.props.value ?? ""), label: el.props.children, disabled: el.props.disabled, group });
    else if (el.props && "children" in el.props) out.push(...optionsOf(el.props.children, group));
  });
  return out;
}

const LIST_MAX = 264;

export function OvSelect({
  value,
  onChange,
  children,
  className,
  disabled,
  title,
  onNeed,
}: {
  value: string;
  onChange: (e: { target: { value: string } }) => void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  title?: string;
  /** the window height this list needs below the top of the window (0 when closed) */
  onNeed: (h: number) => void;
}) {
  const options = optionsOf(children);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const listId = useId();
  const current = options.find((o) => o.value === value);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);

  const openList = () => {
    if (disabled) return;
    const r = trigger.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.max(200, Math.min(320, r.width + 80));
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    setPos({ left, top: r.bottom + 10, width });
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };

  // ask for the room the list takes, and give it back when it closes
  const asking = useRef(false);
  useLayoutEffect(() => {
    if (open && pos) {
      asking.current = true;
      onNeed(Math.ceil(pos.top + (panel.current?.offsetHeight ?? LIST_MAX) + 18));
    } else if (asking.current) {
      asking.current = false;
      onNeed(0);
    }
  }, [open, pos, options.length, onNeed]);
  const needRef = useRef(onNeed);
  needRef.current = onNeed;
  useEffect(() => () => void (asking.current && needRef.current(0)), []);

  useEffect(() => {
    if (!open) return;
    panel.current?.focus({ preventScroll: true });
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !trigger.current?.contains(t)) close(false);
    };
    const onBlur = () => close(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("blur", onBlur);
    };
  }, [open, close]);

  useEffect(() => {
    if (open) panel.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const pick = (o: Opt | undefined) => {
    if (!o || o.disabled) return;
    if (o.value !== value) onChange({ target: { value: o.value } });
    close(true);
  };

  const move = (d: number) => {
    let i = active;
    for (let n = 0; n < options.length; n++) {
      i = (i + d + options.length) % options.length;
      if (!options[i].disabled) break;
    }
    setActive(i);
  };

  const root = typeof document !== "undefined" ? document.querySelector(".ov") : null;

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`ctl dd ${className ?? ""}`}
        disabled={disabled}
        title={title}
        aria-label={title}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        data-open={open ? "" : undefined}
        onClick={() => (open ? close(false) : openList())}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            openList();
          }
        }}
      >
        <span className="dd-label">{current?.label ?? "—"}</span>
        <svg className="dd-caret" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open &&
        pos &&
        root &&
        createPortal(
          <div
            ref={panel}
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-label={title}
            aria-activedescendant={`${listId}-${active}`}
            className="dd-panel"
            style={{ left: pos.left, top: pos.top, width: pos.width, maxHeight: LIST_MAX }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                move(e.key === "ArrowDown" ? 1 : -1);
              } else if (e.key === "Home" || e.key === "End") {
                e.preventDefault();
                setActive(e.key === "Home" ? 0 : options.length - 1);
              } else if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                pick(options[active]);
              } else if (e.key === "Escape" || e.key === "Tab") {
                // Esc closes the list, not the overlay
                e.preventDefault();
                e.stopPropagation();
                close(true);
              }
            }}
          >
            {options.map((o, i) => (
              <div key={`${o.group ?? ""}\u0001${o.value}`} role="presentation">
                {o.group && o.group !== options[i - 1]?.group && <div className="dd-group">{o.group}</div>}
                <div
                  id={`${listId}-${i}`}
                  role="option"
                  data-row={i}
                  aria-selected={o.value === value}
                  aria-disabled={o.disabled || undefined}
                  data-active={i === active ? "" : undefined}
                  className="dd-row"
                  onMouseMove={() => setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(o)}
                >
                  <span>{o.label}</span>
                  {o.value === value && (
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                  )}
                </div>
              </div>
            ))}
          </div>,
          root
        )}
    </>
  );
}
