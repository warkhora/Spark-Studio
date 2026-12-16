/* Settings → Ghosthand: voice prompts, the hotkey, and what happens when it starts. */

import { sttEngine, type SttEngine } from "@/core/ghosthand/voice";
import { ghostSupported, ghostWhyNot } from "@/state/ghost";
import { useStore } from "@/state/store";
import { IconGhosthand } from "../icons";
import { Button, cx, DraftInput, inputCls, Segmented, Toggle } from "../primitives";
import { Row } from "./parts";

/** Electron accelerators: modifiers + one key */
/** an Electron accelerator: modifiers and one key */
export const ACCEL = /^((Ctrl|Control|Alt|Shift|Super|Meta|CommandOrControl|CmdOrCtrl)\+)+([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|Space|Tab|Enter|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right|Plus|Minus|[`~!@#$%^&*()\-_=[\]{};:'",.<>/?\\|])$/i;

export function GhosthandTab() {
  const g = useStore((s) => s.settings.ghosthand);
  const providers = useStore((s) => s.settings.providers);
  const update = useStore((s) => s.updateSettings);
  const toast = useStore((s) => s.toast);
  const setModal = useStore((s) => s.setModal);
  const set = (patch: Partial<typeof g>) => update({ ghosthand: { ...g, ...patch } });
  const engine = sttEngine(g, providers);

  return (
    <div className="space-y-5 p-6">
      <div className="flex gap-3.5">
        <div className="grid size-10 flex-none place-items-center rounded-full bg-gradient-to-br from-violet-400 via-violet-600 to-violet-900 text-white shadow-[0_4px_16px_-4px_rgb(124_58_237/0.7)]">
          <IconGhosthand size={20} />
        </div>
        <div>
          <div className="text-[13.5px] font-medium">Ghosthand</div>
          <p className="mt-1 text-[12px] leading-relaxed text-faint">
            Spark works your mouse and keyboard to do a task in the apps on your screen. Turn it on with the hand button in any message box; click it again to turn it off. It reads each window's controls through Windows accessibility, so it knows exactly where to click, and runs many steps a second. While it's on, a small panel in the bottom-right corner shows what it's doing, also with Spark Studio minimized.
          </p>
          {!ghostSupported && <p className="mt-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-[12px] text-warn-fg">{ghostWhyNot}</p>}
        </div>
      </div>

      <div className="rounded-xl border border-line bg-raised/40 p-3.5 text-[12px] leading-relaxed text-muted">
        <div className="font-medium text-fg">Stopping it</div>
        Press <kbd className="rounded border border-line-strong px-1 font-mono text-[11px]">Esc</kbd> twice quickly, anywhere in Windows, to stop all input at once. Stop on the corner panel does the same. Closing Spark Studio's window ends Ghosthand; minimizing it doesn't.
      </div>

      <Row title="Spoken prompts" desc={`Press the hotkey anywhere in Windows, say what to do, and press it again: it's sent to the conversation Ghosthand is on in. Speech to text: ${engine.label}.`}>
        <Toggle checked={g.voice} onChange={(v) => set({ voice: v })} label="Spoken prompts" />
      </Row>

      <div className={cx("space-y-5", !g.voice && "pointer-events-none opacity-50")}>
        <Row title="Voice hotkey" desc="Like Alt+Space, Ctrl+Shift+Space or Alt+F2. It's taken from other apps only while Ghosthand is on.">
          <DraftInput
            value={g.hotkey}
            delay={600_000}
            onCommit={(v) => {
              const k = v.trim().replace(/\s*\+\s*/g, "+");
              if (!ACCEL.test(k)) return toast(`“${v}” isn't a hotkey Spark can use. Use modifiers and one key, like Alt+Space.`, "error");
              set({ hotkey: k });
            }}
            className={cx(inputCls, "w-48 font-mono text-[12.5px]")}
          />
        </Row>
        <Row title="Speech to text" desc="Auto uses your own Whisper endpoint if you add one, then Groq's Whisper, then Gemini.">
          <Segmented<SttEngine>
            size="sm"
            value={g.stt}
            onChange={(v) => set({ stt: v })}
            options={[
              { value: "auto", label: "Auto" },
              { value: "endpoint", label: "Whisper endpoint" },
              { value: "groq", label: "Groq" },
              { value: "gemini", label: "Gemini" },
            ]}
          />
        </Row>
        <Row title="Whisper endpoint" desc="Fast local speech to text: an OpenAI-compatible server on this computer (faster-whisper, whisper.cpp, LocalAI…) or OpenAI itself. Its address ends in /v1.">
          <div className="flex w-64 flex-col gap-1.5">
            <DraftInput value={g.sttUrl} onCommit={(v) => set({ sttUrl: v.trim() })} placeholder="http://localhost:8000/v1" className={cx(inputCls, "font-mono text-[12px]")} />
            <DraftInput value={g.sttModel} onCommit={(v) => set({ sttModel: v.trim() })} placeholder="Model (whisper-1)" className={cx(inputCls, "font-mono text-[12px]")} />
            <DraftInput value={g.sttKey} onCommit={(v) => set({ sttKey: v.trim() })} placeholder="Key, if it needs one" className={cx(inputCls, "font-mono text-[12px]")} />
          </div>
        </Row>
      </div>

      <Row title="Minimize Spark Studio when it starts" desc="So the apps it works in aren't hidden behind Spark Studio's window. The corner panel stays.">
        <Toggle checked={g.minimize} onChange={(v) => set({ minimize: v })} label="Minimize when it starts" />
      </Row>

      <Row title="What it asks first" desc="Deleting files, sending email or messages, system settings, payments and terminal commands follow Settings, Permissions. When one is set to Ask, Ghosthand pauses and the corner panel opens with Accept and Deny. Payments always ask. Passwords, card numbers and codes are never typed by Spark.">
        <Button size="sm" onClick={() => setModal("settings", "permissions")}>
          Permissions
        </Button>
      </Row>
    </div>
  );
}
