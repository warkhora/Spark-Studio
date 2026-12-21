import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { EFFORT_LABEL, effortSupport, resolveEffort, type Effort, type EffortLevel } from "@/core/effort";
import { kindOf } from "@/core/providers";
import { selectModel, useActiveSession, useStore } from "@/state/store";
import { caretCls, pillCls } from "./ComposerControls";
import { IconBrain, IconChevronDown } from "./icons";
import { cx, PopoverPanel, useDismiss } from "./primitives";

/** "default": a model without effort levels sends nothing (Auto) */
type Stop = EffortLevel | "default" | "persistent";

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Reasoning effort in the composer toolbar: a horizontal slider from the lowest level the
    model accepts to its highest, with Persistent Mode at the far right. Calm blue on every
    ordinary level; reaching Persistent sends a purple wave across the track from right to left. */
export function EffortPill() {
  const session = useActiveSession();
  const provider = useStore((s) => s.settings.provider);
  const cfg = useStore((s) => s.settings.providers[s.settings.provider]);
  const fallback = useStore((s) => s.settings.effort);
  const model = useStore(selectModel);
  const setSessionEffort = useStore((s) => s.setSessionEffort);
  const setPersistent = useStore((s) => s.setPersistent);
  const running = useStore((s) => !!s.running);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));

  const support = effortSupport(kindOf(provider), model, cfg);
  // Persistent Mode is a workspace feature: the minimal Chat stays in Chat mode
  const canPersist = !session.buddy && !session.partner && !session.chatView;
  const persistent = canPersist && !!session.persist?.on;
  const levels = support?.levels ?? [];
  const stops: Stop[] = [...(levels.length ? levels : canPersist ? (["default"] as const) : []), ...(canPersist ? (["persistent"] as const) : [])];

  const chosen: Effort = session.effort ?? fallback;
  const effective = resolveEffort(chosen, support);
  const auto = !persistent && effective === "auto";
  // where the knob sits: the chosen level, or (on Auto) the model's default, else the middle
  const hint = levels.find((l) => l === support?.defaultHint);
  const at: number = persistent
    ? stops.length - 1
    : !levels.length
      ? 0
      : auto
        ? hint
          ? stops.indexOf(hint)
          : Math.floor((levels.length - 1) / 2)
        : Math.max(0, stops.indexOf(effective as EffortLevel));

  if (!stops.length) {
    return (
      <button disabled className={pillCls()} title="This model has no adjustable reasoning effort">
        <IconBrain size={15} className="ctl-icon" />
        <span className="ctl-label">Effort</span>
      </button>
    );
  }

  const pick = (i: number) => {
    const s = stops[Math.max(0, Math.min(stops.length - 1, i))];
    if (s === "persistent") {
      if (!persistent) setPersistent(true);
      return;
    }
    if (persistent) setPersistent(false);
    if (s === "default") return void (auto || setSessionEffort("auto"));
    if (s !== effective || auto) setSessionEffort(s);
  };

  const label = persistent ? "Persistent" : auto ? "Effort" : `${EFFORT_LABEL[effective]} effort`;

  return (
    <div className="relative" ref={ref}>
      <button
        disabled={running}
        onClick={() => setOpen((o) => !o)}
        className={cx(pillCls(open || !auto), persistent && "effort-pill-persistent")}
        title={persistent ? "Persistent Mode: highest effort, keeps improving until you press Finish" : "Reasoning effort for this session"}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <IconBrain size={15} className="ctl-icon" />
        <span className="ctl-label">{label}</span>
        <IconChevronDown size={11} className={cx("ctl-label", caretCls(open))} />
      </button>
      <PopoverPanel open={open} role="dialog" className="bottom-9 left-0 w-[min(500px,calc(100vw-24px))] p-0">
        <EffortSlider
          stops={stops}
          at={at}
          auto={auto}
          persistent={persistent}
          defaultHint={support?.defaultHint}
          model={model}
          onPick={pick}
          onAuto={() => {
            if (persistent) setPersistent(false);
            setSessionEffort("auto");
          }}
          onSettingsDefault={session.effort ? () => (persistent && setPersistent(false), setSessionEffort(undefined)) : undefined}
          fallbackLabel={EFFORT_LABEL[fallback]}
          open={open}
        />
      </PopoverPanel>
    </div>
  );
}

function EffortSlider(props: {
  stops: Stop[];
  at: number;
  auto: boolean;
  persistent: boolean;
  defaultHint?: string;
  model: string;
  onPick: (i: number) => void;
  onAuto: () => void;
  onSettingsDefault?: () => void;
  fallbackLabel: string;
  open: boolean;
}) {
  const { stops, at, auto, persistent, onPick } = props;
  const track = useRef<HTMLDivElement>(null);
  // while dragging: where the pointer is (0..1 along the stops), followed 1:1; null otherwise
  const [drag, setDrag] = useState<number | null>(null);
  // the takeover: "wave" while the purple sweeps in, "settled" once it owns the track
  const [phase, setPhase] = useState<"blue" | "wave" | "settled">(persistent ? "settled" : "blue");
  const was = useRef(persistent);

  useEffect(() => {
    if (persistent && !was.current) setPhase(reduced() ? "settled" : "wave");
    if (!persistent) setPhase("blue");
    was.current = persistent;
  }, [persistent]);

  // opened already on Persistent: no replay
  useEffect(() => {
    if (props.open && persistent) setPhase((p) => (p === "wave" ? p : "settled"));
  }, [props.open, persistent]);

  const n = stops.length;
  // each stop sits in the middle of its own column, so the labels below never crowd
  const pos = (f: number) => (n <= 1 ? 50 : ((f * (n - 1) + 0.5) / n) * 100);
  const frac = (i: number) => (n <= 1 ? 1 : i / (n - 1));
  const fracAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    const a = r.left + r.width * (0.5 / n);
    const b = r.right - r.width * (0.5 / n);
    return Math.max(0, Math.min(1, (clientX - a) / Math.max(1, b - a)));
  };
  const nearest = (f: number) => Math.round(f * (n - 1));

  const down = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* a pointer that's already gone */
    }
    e.currentTarget.focus();
    setDrag(fracAt(e.clientX));
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    if (drag !== null) setDrag(fracAt(e.clientX));
  };
  // only on release: snap to the nearest level (the knob glides there)
  const up = (e: RPointerEvent<HTMLDivElement>) => {
    if (drag === null) return;
    const f = fracAt(e.clientX);
    setDrag(null);
    onPick(nearest(f));
  };
  const cancel = () => setDrag(null);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
    if (step) {
      e.preventDefault();
      onPick(at + step);
    } else if (e.key === "Home") onPick(0);
    else if (e.key === "End") onPick(n - 1);
  };

  const name = (s: Stop) => (s === "persistent" ? "Persistent" : s === "default" ? "Default" : EFFORT_LABEL[s]);
  const top = stops.filter((s) => s !== "persistent" && s !== "default").slice(-1)[0];
  const live = drag !== null ? nearest(drag) : at;
  const current =
    drag !== null
      ? name(stops[live])
      : persistent
        ? "Persistent"
        : auto
          ? `Auto · model default${props.defaultHint ? ` (${props.defaultHint})` : ""}`
          : name(stops[at]);
  const f = drag ?? frac(at);
  const purple = phase !== "blue" && drag === null;

  return (
    <div className={cx("effort-frame relative rounded-[inherit] px-5 pb-4 pt-3.5", persistent && phase === "settled" && "effort-glow")}>
      <div className="flex items-baseline gap-2">
        <span className="text-[11.5px] text-faint">Reasoning effort · this session</span>
        <span className="flex-1" />
        <button onClick={props.onAuto} className={cx("rounded-md px-2 py-0.5 text-[11.5px]", auto ? "bg-hover text-fg" : "text-faint hover:text-muted")} title="Send nothing and let the model decide">
          Auto
        </button>
      </div>
      <div className={cx("mt-1 text-[15px] font-medium", (drag !== null ? stops[live] === "persistent" : persistent) ? "effort-persistent-text" : "text-fg")}>{current}</div>

      <div
        ref={track}
        role="slider"
        tabIndex={0}
        aria-label="Reasoning effort"
        aria-valuemin={0}
        aria-valuemax={n - 1}
        aria-valuenow={live}
        aria-valuetext={current}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onKeyDown={key}
        data-dragging={drag !== null || undefined}
        className="effort-track-hit relative mt-4 h-8 cursor-pointer outline-none"
      >
        <div className="effort-track absolute top-1/2 h-[10px] -translate-y-1/2 overflow-hidden rounded-full" style={{ left: `${pos(0)}%`, right: `${pos(0)}%` }}>
          {/* calm blue up to the knob */}
          <div className={cx("effort-fill absolute inset-y-0 left-0 rounded-full", auto && drag === null && stops[at] !== "default" && "is-auto")} style={{ width: `${f * 100}%` }} />
          {/* Persistent: the purple wave, then the shimmer */}
          {purple && (
            <div
              className={cx("effort-purple absolute inset-0 rounded-full", phase === "wave" ? "is-wave" : "is-settled")}
              onAnimationEnd={(e) => {
                if (e.animationName === "effort-wave-in") setPhase("settled");
              }}
            >
              {phase === "settled" && <span className="effort-bubbles" aria-hidden="true" />}
            </div>
          )}
        </div>
        {stops.map((s, i) => (
          <span key={s} className={cx("effort-tick", frac(i) <= f + 1e-6 ? "is-on" : "")} style={{ left: `${pos(frac(i))}%` }} aria-hidden="true" />
        ))}
        <span className={cx("effort-knob", auto && drag === null && stops[at] !== "default" && "is-auto")} style={{ left: `${pos(f)}%` }} aria-hidden="true" />
      </div>
      <div className="mt-1.5 grid" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {stops.map((s, i) => (
          <button
            key={s}
            type="button"
            tabIndex={-1}
            onClick={() => onPick(i)}
            className={cx(
              "px-0.5 text-center text-[11.5px] leading-tight",
              s === "persistent" ? "effort-persistent-text font-medium" : i === live && (drag !== null || ((!auto || s === "default") && !persistent)) ? "text-fg" : "text-faint hover:text-muted"
            )}
          >
            {name(s)}
          </button>
        ))}
      </div>
      <p className="mt-3 text-[12px] leading-relaxed text-faint">
        {persistent
          ? "Highest effort with Subagents on. After your task Spark keeps improving it, pass after pass (features, edge cases, bugs), until you press Finish."
          : top && stops[at] === top && !auto
            ? `${name(top)} uses noticeably more tokens${top === "max" && /claude/i.test(props.model) ? " (about 3.5x Medium)" : ""}.`
            : "Lower is faster and cheaper; higher thinks longer. Persistent, at the far right, keeps going until you press Finish."}
      </p>
      {props.onSettingsDefault && (
        <button onClick={props.onSettingsDefault} className="mt-2 text-[11.5px] text-faint hover:text-muted">
          Use Settings default ({props.fallbackLabel})
        </button>
      )}
    </div>
  );
}
