import { HISTORY_LEVELS, shapeHistory, type HistoryLevel } from "@/core/agent/context";
import { useActiveSession, useStore } from "@/state/store";
import { historyTokens } from "../ComposerExtras";
import { IconCheck } from "../icons";
import { cx, formatTokens } from "../primitives";

const LEVELS: Record<HistoryLevel, { label: string; desc: string }> = {
  full: { label: "Full", desc: "Every message, with everything the tools returned. Nothing is forgotten, and long conversations get expensive." },
  standard: { label: "Standard", desc: "The 10 newest messages. Older ones become a short summary, and long tool output is shortened once it has been used." },
  low: { label: "Low", desc: "Short snippets of the last 3 prompts and replies. The cheapest, for work where every request stands on its own." },
};

export function TokensTab() {
  const level = useStore((s) => s.settings.historyLevel);
  const update = useStore((s) => s.updateSettings);
  const session = useActiveSession();
  return (
    <div className="p-6">
      <div className="text-[13.5px] font-medium">Conversation history</div>
      <p className="mt-0.5 max-w-[520px] text-[12px] text-faint">Models remember nothing between messages, so Spark sends the conversation along with each one. This sets how much of it.</p>
      <div className="mt-4 space-y-2" role="radiogroup" aria-label="Conversation history">
        {HISTORY_LEVELS.map((l) => {
          const active = l === level;
          return (
            <button
              key={l}
              role="radio"
              aria-checked={active}
              onClick={() => update({ historyLevel: l })}
              className={cx("flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left transition-colors", active ? "border-line-strong bg-hover" : "border-line hover:bg-hover/50")}
            >
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-[13px]">
                  {LEVELS[l].label}
                  {l === "standard" && <span className="text-[11px] text-faint">default</span>}
                </span>
                <span className="mt-0.5 block text-[12px] leading-relaxed text-faint">{LEVELS[l].desc}</span>
                {session.history.length > 0 && <span className="mt-1.5 block text-[11.5px] tabular-nums text-muted">This conversation: about {formatTokens(historyTokens(shapeHistory(session.history, l)))} tokens</span>}
              </span>
              {active && <IconCheck size={14} className="mt-0.5 flex-none" />}
            </button>
          );
        })}
      </div>
      <div className="mt-6 border-t border-line pt-5">
        <div className="text-[13.5px] font-medium">Tools</div>
        <p className="mt-0.5 max-w-[520px] text-[12px] leading-relaxed text-faint">
          Spark sends only the essential tools with each message. The model loads web research, 3D, GitHub and the rest when a task needs them. To have some ready from the start, switch them on under Tools in the prompt box.
        </p>
      </div>
      <div className="mt-5 border-t border-line pt-5">
        <div className="text-[13.5px] font-medium">Prompt caching</div>
        <p className="mt-0.5 max-w-[520px] text-[12px] leading-relaxed text-faint">Always on where the provider offers it. The part of a request that was sent before costs a fraction of the price.</p>
      </div>
    </div>
  );
}
