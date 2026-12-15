/* A toolbar button that opens a menu. */

import { useRef, useState } from "react";
import { IconChevronDown } from "../icons";
import { cx, PopoverPanel, useDismiss } from "../primitives";

export function Menu({ label, children, align = "left" }: { label: React.ReactNode; children: (close: () => void) => React.ReactNode; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));
  return (
    <div ref={ref} className="relative">
      <button className={cx("cw-tool gap-1 px-2 text-[12.5px]", open && "cw-tool-on")} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {label}
        <IconChevronDown size={11} className="text-faint" />
      </button>
      <PopoverPanel open={open} role="menu" origin={align === "right" ? "top right" : "top left"} className={cx("top-9 z-40 max-h-[70vh] min-w-[200px] overflow-y-auto p-1.5", align === "right" ? "right-0" : "left-0")} autoFocus={false}>
        {children(() => setOpen(false))}
      </PopoverPanel>
    </div>
  );
}
