/* SparkBuddy → Remote Control: a Telegram bot relayed by the Local Bridge.
   The bridge long-polls Telegram's getUpdates from the user's own PC, so nothing
   is exposed publicly; it only listens to (and writes to) the one configured chat. */

import { useState } from "react";
import { bridgeTelegramTest } from "@/core/connectors/bridge";
import { isDesktop } from "@/core/platform";
import { useStore } from "@/state/store";
import { BridgePill } from "../settings/ConnectorsTab";
import { Button, cx, DraftInput, Field, inputCls, Modal, Toggle } from "../primitives";

export function RemoteControlModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const remote = useStore((s) => s.settings.remote);
  const bridgeCfg = useStore((s) => s.settings.connectors.bridge);
  const bridge = useStore((s) => s.bridge);
  const update = useStore((s) => s.updateSettings);
  const setModal = useStore((s) => s.setModal);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const patch = (p: Partial<typeof remote>) => update({ remote: { ...useStore.getState().settings.remote, ...p } });
  const online = bridgeCfg.enabled && bridge.state === "online";

  const test = async () => {
    setBusy(true);
    setResult(null);
    try {
      const r = await bridgeTelegramTest(bridgeCfg, remote);
      setResult(r.ok ? { ok: true, text: `Sent a test message from @${r.bot ?? "your bot"} — check Telegram.` } : { ok: false, text: r.error ?? "Telegram rejected the request." });
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Remote Control" subtitle="Run and approve your SparkBuddies from your phone through Telegram." width="max-w-xl">
      <div className="space-y-4 overflow-y-auto p-6">
        <div className="flex items-center justify-between gap-3 rounded-xl border border-line px-4 py-3">
          <div className="min-w-0">
            <div className="text-[13px] font-medium">Local Bridge</div>
            <div className="text-[12px] text-faint">{isDesktop ? "Built into Spark Studio. It talks to Telegram from your computer, so no public server is needed." : "The bridge on your PC talks to Telegram — no public server or webhook needed."}</div>
          </div>
          {bridgeCfg.enabled ? (
            <BridgePill status={bridge} />
          ) : (
            <Button
              size="sm"
              onClick={() => {
                onClose();
                setModal("settings", "connectors");
              }}
            >
              {isDesktop ? "Turn on" : "Set up bridge"}
            </Button>
          )}
        </div>

        <ol className="list-decimal space-y-1 pl-5 text-[12.5px] leading-relaxed text-muted">
          <li>
            In Telegram, message <span className="font-mono text-fg">@BotFather</span>, send <span className="font-mono text-fg">/newbot</span>, and copy the bot token.
          </li>
          <li>
            Send your new bot any message, then get your chat ID (for example from <span className="font-mono text-fg">@userinfobot</span>).
          </li>
          <li>Paste both below, turn it on, and press Send test.</li>
        </ol>

        <Field label="Bot token" hint={isDesktop ? "Stored on this computer. It never goes to Spark's servers." : "Stored in this browser and on your PC by the bridge (~/.spark-bridge/state.json). It never goes to Spark's servers."}>
          <DraftInput className={cx(inputCls, "font-mono text-[12.5px]")} type="password" autoComplete="off" value={remote.telegramToken} onCommit={(v) => patch({ telegramToken: v.trim() })} placeholder="123456789:AA…" />
        </Field>
        <Field label="Your chat ID" hint="The bot ignores every other chat.">
          <DraftInput className={cx(inputCls, "font-mono text-[12.5px]")} value={remote.telegramChatId} onCommit={(v) => patch({ telegramChatId: v.trim() })} placeholder="123456789" />
        </Field>
        <label className="flex items-center justify-between gap-3 rounded-xl border border-line px-4 py-3">
          <span>
            <span className="block text-[13px] font-medium">Enable Telegram remote control</span>
            <span className="block text-[12px] text-faint">Then turn on “Mirror to Telegram” for each SparkBuddy that should report to your phone.</span>
          </span>
          <Toggle checked={remote.enabled} onChange={(v) => patch({ enabled: v })} label="Enable Telegram remote control" />
        </label>

        <div className="rounded-xl border border-line px-4 py-3 text-[12px] leading-relaxed text-faint">
          <div className="mb-1 text-[12.5px] font-medium text-muted">From your phone</div>
          <div>
            <span className="font-mono text-muted">/list</span> — your buddies and their status · <span className="font-mono text-muted">/run inbox triage check invoices</span> — give a buddy a task ·{" "}
            plain text goes to the buddy you used last. Permission requests arrive with <span className="text-muted">Allow once</span> / <span className="text-muted">Deny</span> buttons.
          </div>
          <div className="mt-1.5">
            {isDesktop
              ? "Works while Spark Studio is open or in the system tray and your computer is awake. Tasks sent while it's fully quit arrive the next time it starts."
              : "Tasks sent while Spark Studio is closed wait on your PC and run the next time a Spark Studio tab is open (a background tab is enough for 24/7 runs)."}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className={cx("text-[12px]", result ? (result.ok ? "text-ok" : "text-bad") : "text-faint")}>{result?.text ?? (online ? "" : "Start the Local Bridge to test.")}</div>
          <Button size="sm" variant="primary" onClick={test} disabled={busy || !online || !remote.telegramToken || !remote.telegramChatId} className="ml-auto">
            {busy ? "Sending…" : "Send test"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
