/* sparkstudioai.vercel.app/chat: Spark Chat on the web, the same component as the desktop app's
   Chat view (ui/chatlite/ChatLite.tsx). Sign-in first (the same Firebase account as the app);
   then the chats sync with the account. The workspace itself (Code, Cowork, Terminal, the 3D
   sandbox, Ghosthand) stays in the desktop app. */

import { useEffect } from "react";
import { startAccount, useAccount } from "@/state/account";
import { startChatSync } from "@/state/chatSync";
import { useStore } from "@/state/store";
import { ChatLite } from "@/ui/chatlite/ChatLite";
import { IconX } from "@/ui/icons";
import { cx, Modal } from "@/ui/primitives";
import { ProvidersTab } from "@/ui/SettingsModal";
import { SignInGate } from "@/ui/SignIn";
import { LiquidGlass, useApplyTheme } from "@/ui/themes";

export default function ChatPage() {
  useApplyTheme();
  const status = useAccount((s) => s.status);

  useEffect(() => {
    document.documentElement.classList.add("chat-page");
    document.title = "Spark Chat";
    // the homepage's "Spark Studio is now a desktop app" note isn't for people who chat here
    try {
      localStorage.setItem("spark.site.moveDismissed", "1");
    } catch {
      /* storage blocked */
    }
    return () => document.documentElement.classList.remove("chat-page");
  }, []);
  // a saved sign-in: reconnect (sign-in, preferences and opt-in keys sync as in the app)
  useEffect(startAccount, []);
  useEffect(() => (status === "signedIn" ? startChatSync() : undefined), [status]);
  // nothing goes on behind the sign-in screen
  useEffect(() => {
    const s = useStore.getState();
    if (status === "signedOut" && s.running) s.stop();
  }, [status]);

  if (status === "signedOut")
    return (
      <>
        <SignInGate title="Sign in to Spark Chat" blurb={<>Chat with any model using your own API key. Your chats are saved to your Spark account, so they're also in the desktop app's Chat.</>} />
        <Toasts />
      </>
    );

  if (status === "loading")
    return (
      <div className="app-bg grid h-full place-items-center text-[13px] text-faint" role="status">
        Signing you in…
      </div>
    );

  return (
    <div className="app-bg flex h-full flex-col overflow-hidden">
      <LiquidGlass />
      <ChatLite />
      <KeysDialog />
      <Toasts />
    </div>
  );
}

/** the model picker's "manage providers" and "Add a key": the API keys and nothing else of Settings */
function KeysDialog() {
  const open = useStore((s) => s.modal === "settings");
  const setModal = useStore((s) => s.setModal);
  return (
    <Modal open={open} onClose={() => setModal(null)} title="Models & API keys" subtitle="Keys stay in this browser and go only to the provider (or to Spark's pass-through proxy where a provider needs one)." width="max-w-4xl" bodyClassName="h-[min(560px,70vh)] p-0">
      <ProvidersTab />
    </Modal>
  );
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  return (
    <div className="pointer-events-none fixed bottom-24 left-1/2 z-[80] flex -translate-x-1/2 flex-col items-center gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cx(
            "fade-in pointer-events-auto flex max-w-md items-center gap-3 rounded-xl border bg-panel px-4 py-2.5 text-[13px] shadow-2xl",
            t.tone === "error" ? "border-bad/30 text-bad-fg" : t.tone === "success" ? "border-ok/25 text-fg" : "border-line-strong text-fg"
          )}
          role="status"
        >
          <span className="flex-1">{t.kind === "notice" ? `${t.title}: ${t.text}` : t.text}</span>
          <button onClick={() => dismiss(t.id)} className="text-faint hover:text-fg" aria-label="Dismiss">
            <IconX size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
