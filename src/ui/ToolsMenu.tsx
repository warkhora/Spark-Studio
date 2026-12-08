import { useMemo, useRef, useState } from "react";
import { CORE_TOOLS, type ToolGroup } from "@/core/agent/toolGroups";
import { useActiveSession, useStore } from "@/state/store";
import { groupsOf } from "@/state/tools";
import { caretCls, pillCls } from "./ComposerControls";
import { IconChevron, IconChevronDown, IconKey, IconWrench } from "./icons";
import { cx, PopoverPanel, Toggle, useDismiss } from "./primitives";

const title = (name: string) => {
  const t = name.replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** which tools are sent along with every message of this conversation */
export function ToolsMenu() {
  const session = useActiveSession();
  const settings = useStore((s) => s.settings);
  const bridge = useStore((s) => s.bridge);
  const setTools = useStore((s) => s.setTools);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));
  const { mode, buddy } = session;
  const groups = useMemo(() => (open ? groupsOf({ mode, buddy }, settings, bridge) : []), [open, mode, buddy, settings, bridge]);
  const on = new Set(session.tools);

  const toggleGroup = (g: ToolGroup, v: boolean) => {
    const needed = v ? groups.filter((x) => g.needs?.includes(x.id)).flatMap((x) => x.tools) : groups.filter((x) => x.needs?.includes(g.id)).flatMap((x) => x.tools);
    setTools([...g.tools, ...needed], v);
  };
  const toggleOne = (g: ToolGroup, name: string, v: boolean) => {
    const needed = v ? groups.filter((x) => g.needs?.includes(x.id)).flatMap((x) => x.tools) : [];
    setTools([name, ...needed], v);
  };

  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className={pillCls(open || on.size > 0)} aria-haspopup="dialog" aria-expanded={open} aria-label="Tools" title="Which tools the model gets with every message">
        <IconWrench size={15} className="ctl-icon" />
        <span className="ctl-label">Tools</span>
        {on.size > 0 && <span className="tabular-nums text-faint">+{on.size}</span>}
        <IconChevronDown size={11} className={cx("ctl-label", caretCls(open))} />
      </button>
      <PopoverPanel open={open} role="dialog" className="tools-menu bottom-9 left-0 w-[340px] max-w-[calc(100vw-2rem)]">
        <div className="border-b border-line px-3.5 py-2.5">
          <div className="flex items-center gap-1.5 text-[12.5px] text-fg">
            <IconKey size={12} className="text-faint" />
            Always on
          </div>
          <div className="mt-1 text-[11.5px] leading-relaxed text-faint">{CORE_TOOLS[mode].map(title).join(", ")}</div>
        </div>
        <div className="max-h-[min(380px,50vh)] overflow-y-auto p-1.5">
          <p className="px-2 pb-1.5 pt-1 text-[11.5px] leading-snug text-faint">The model loads these by itself when it needs them. What you switch on here is sent every time, which costs more tokens.</p>
          {groups.map((g) => {
            const n = g.tools.filter((t) => on.has(t)).length;
            return (
              <div key={g.id}>
                <div className="flex items-center gap-2 rounded-lg py-1 pl-1 pr-2 transition-colors hover:bg-hover/60">
                  <button
                    onClick={() => setShown(shown === g.id ? null : g.id)}
                    aria-expanded={shown === g.id}
                    className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left"
                    title={g.hint}
                  >
                    <IconChevron size={11} className={cx("flex-none text-dim transition-transform duration-200", shown === g.id && "rotate-90")} />
                    <span className="min-w-0 truncate text-[13px]">{g.label}</span>
                    <span className="flex-none text-[11px] tabular-nums text-dim">{n && n < g.tools.length ? `${n} of ${g.tools.length}` : g.tools.length}</span>
                  </button>
                  <Toggle checked={n === g.tools.length} onChange={(v) => toggleGroup(g, v)} label={g.label} />
                </div>
                {shown === g.id && (
                  <div className="mb-1 ml-[9px] border-l border-line pl-3">
                    {g.tools.map((t) => (
                      <div key={t} className="flex items-center gap-2 py-1 pr-2">
                        <span className="min-w-0 flex-1 truncate text-[12px] text-muted" title={t}>
                          {title(t)}
                        </span>
                        <Toggle checked={on.has(t)} onChange={(v) => toggleOne(g, t, v)} label={title(t)} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </PopoverPanel>
    </div>
  );
}
