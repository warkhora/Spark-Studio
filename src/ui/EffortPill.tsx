import { useRef, useState } from "react";
import { EFFORT_LABEL, effortSupport, resolveEffort, type Effort } from "@/core/effort";
import { kindOf } from "@/core/providers";
import { selectModel, useActiveSession, useStore } from "@/state/store";
import { caretCls, pillCls } from "./ComposerControls";
import { IconBrain, IconCheck, IconChevronDown } from "./icons";
import { cx, PopoverPanel, useDismiss } from "./primitives";

/** Reasoning-effort pill in the composer toolbar. Lists only the levels the selected model
    supports; for models without adjustable effort it stays visible but disabled. */
export function EffortPill() {
  const session = useActiveSession();
  const provider = useStore((s) => s.settings.provider);
  const cfg = useStore((s) => s.settings.providers[s.settings.provider]);
  const fallback = useStore((s) => s.settings.effort);
  const model = useStore(selectModel);
  const setSessionEffort = useStore((s) => s.setSessionEffort);
  const running = useStore((s) => !!s.running);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));

  const support = effortSupport(kindOf(provider), model, cfg);
  if (!support) {
    return (
      <button disabled className={pillCls()} title="This model has no adjustable reasoning effort">
        <IconBrain size={15} className="ctl-icon" />
        <span className="ctl-label">Effort</span>
      </button>
    );
  }

  const chosen: Effort = session.effort ?? fallback;
  const effective = resolveEffort(chosen, support);
  const options: Effort[] = ["auto", ...support.levels];
  const top = support.levels.length >= 3 ? support.levels[support.levels.length - 1] : null;

  return (
    <div className="relative" ref={ref}>
      <button
        disabled={running}
        onClick={() => setOpen((o) => !o)}
        className={pillCls(open || effective !== "auto")}
        title="Reasoning effort for this session"
        aria-label={effective === "auto" ? "Effort" : `${EFFORT_LABEL[effective]} effort`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <IconBrain size={15} className="ctl-icon" />
        <span className="ctl-label">{effective === "auto" ? "Effort" : `${EFFORT_LABEL[effective]} effort`}</span>
        <IconChevronDown size={11} className={cx("ctl-label", caretCls(open))} />
      </button>
      <PopoverPanel open={open} role="listbox" className="bottom-9 left-0 w-56 p-1.5">
        <div className="px-2.5 pb-1.5 pt-1 text-[11px] text-faint">Reasoning effort · this session</div>
        {options.map((o) => (
          <button
            key={o}
            role="option"
            aria-selected={effective === o}
            onClick={() => {
              setSessionEffort(o);
              setOpen(false);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-hover"
          >
            <span className="flex-1">
              {EFFORT_LABEL[o]}
              {o === "auto" && <span className="text-faint"> · model default{support.defaultHint ? ` (${support.defaultHint})` : ""}</span>}
            </span>
            {o === top && (
              <span className="flex-none rounded-full bg-warn/15 px-1.5 py-px text-[10.5px] font-medium text-warn" title="Uses noticeably more tokens than Medium">
                {o === "max" && /claude/i.test(model) ? "~3.5x Usage" : "More usage"}
              </span>
            )}
            {effective === o && <IconCheck size={13} />}
          </button>
        ))}
        {session.effort && (
          <button onClick={() => (setSessionEffort(undefined), setOpen(false))} className="mt-1 w-full border-t border-line px-2.5 pt-1.5 text-left text-[11px] text-faint hover:text-muted">
            Use Settings default ({EFFORT_LABEL[fallback]})
          </button>
        )}
      </PopoverPanel>
    </div>
  );
}
