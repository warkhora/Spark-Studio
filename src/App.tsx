import { ModHost } from "./ui/mods/ModHost";
import { lazy, Suspense, useEffect, useState } from "react";
import { clearTick, tickInterval } from "./core/runtime/clock";
import { NOTIF_PROMPTED_KEY, notificationsSupported, requestNotifications } from "./core/runtime/notify";
import { BuddyPage } from "./ui/buddy/BuddyPage";
import { ChatArea } from "./ui/chat/ChatArea";
import { Thread } from "./ui/chat/Thread";
import { CommandPalette } from "./ui/CommandPalette";
import { Composer } from "./ui/Composer";
import { Hud } from "./ui/Hud";
import { IconX } from "./ui/icons";
import { MarketPage } from "./ui/market/MarketPage";
import { PublishModal } from "./ui/market/PublishModal";
import { TerminalPanel } from "./ui/terminal/TerminalPanel";
import { BrandLogo, BuddyAvatar } from "./ui/BrandLogo";
import { Button, cx } from "./ui/primitives";
import { SettingsModal } from "./ui/SettingsModal";
import { SplitWorkspace } from "./ui/SidePanel";
import { Sidebar } from "./ui/Sidebar";
import { useFlip } from "./ui/motion";
import { LiquidGlass, useApplyTheme } from "./ui/themes";
import { TopBar } from "./ui/TopBar";
import { UsageModal } from "./ui/UsageModal";
import { SetupWizard, setupPending } from "./ui/SetupWizard";
import { useBuilder } from "./state/builder";
import { startAccount, useAccount } from "./state/account";
import { SignInGate } from "./ui/SignIn";
import { UpdateModal } from "./ui/UpdateModal";
import { startUpdates } from "./state/update";
import { startCliSync } from "./state/cliSync";
import { useStore } from "./state/store";
import { startCowork } from "./state/cowork";
import { initGhosthand } from "./state/ghostControl";
import { initOverlayHost } from "./state/overlayHost";
import { initOAuth } from "./state/oauth";
import { MissionControl } from "./ui/mission/MissionControl";
import { ResumeCard } from "./ui/ResumeCard";
import { openMission, useMission } from "./state/mission";
import { resumeRemote, stopRemote, useRemote } from "./state/remote";

const CoworkPage = lazy(() => import("./ui/cowork/CoworkPage"));
/* Spark Chat: the minimal Chat, the same component as sparkstudioai.vercel.app/chat */
const ChatLite = lazy(() => import("./ui/chatlite/ChatLite").then((m) => ({ default: m.ChatLite })));

export default function App() {
  const setModal = useStore((s) => s.setModal);
  const hasProvider = useStore((s) => Object.values(s.settings.providers).some((p) => p?.apiKey || p?.baseUrl));
  useApplyTheme();

  // a saved sign-in: reconnect and sync (nothing loads when signed out)
  useEffect(startAccount, []);
  // conversations shared with the `spark` command
  useEffect(startCliSync, []);
  // new versions of the app
  useEffect(startUpdates, []);
  // Spark Cowork's files (and their sync) load at start, the editors only when opened
  useEffect(startCowork, []);
  // Ghosthand: the HUD, Esc Esc and the voice hotkey reach the page from here
  useEffect(initGhosthand, []);
  useEffect(initOverlayHost, []);
  useEffect(initOAuth, []);

  // Local Bridge status pill: poll while enabled (cheap GET /info on 127.0.0.1)
  const bridgeOn = useStore((s) => s.settings.connectors.bridge.enabled && !!s.settings.connectors.bridge.token.trim());
  const bridgeKey = useStore((s) => `${s.settings.connectors.bridge.url}|${s.settings.connectors.bridge.token}`);
  useEffect(() => {
    const refresh = () => void useStore.getState().refreshBridge();
    refresh();
    if (!bridgeOn) return;
    const t = window.setInterval(() => {
      if (!document.hidden && !useStore.getState().running) refresh();
    }, 15_000);
    return () => window.clearInterval(t);
  }, [bridgeOn, bridgeKey]);

  // SparkBuddy heartbeat: schedules, daemon sync and queued Telegram tasks (worker clock,
  // so it keeps running in a background tab)
  useEffect(() => {
    const tick = () => void (useAccount.getState().status !== "signedOut" && useStore.getState().buddyTick());
    const t = tickInterval(tick, 20_000);
    const first = window.setTimeout(tick, 4000);
    return () => {
      clearTick(t);
      window.clearTimeout(first);
    };
  }, []);

  const view = useStore((s) => s.view);

  // Mission Control: Ctrl+Shift+M
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        openMission(!useMission.getState().open);
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  // Mobile Remote comes back after a restart (until its link expires), and ends with the sign-in
  const accountStatus = useAccount((s) => s.status);
  useEffect(() => {
    if (accountStatus === "signedIn") resumeRemote();
    else if (accountStatus === "signedOut" && useRemote.getState().status !== "off") void stopRemote();
  }, [accountStatus]);

  // Spark Chat's conversations follow the account to the web (and back)
  useEffect(() => {
    if (accountStatus !== "signedIn") return;
    let stop: (() => void) | null = null;
    let gone = false;
    void import("./state/chatSync")
      .then((m) => {
        if (!gone) stop = m.startChatSync();
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      stop?.();
    };
  }, [accountStatus]);

  // nothing goes on behind the sign-in screen
  const signedOut = useAccount((s) => s.status === "signedOut");
  useEffect(() => {
    const s = useStore.getState();
    if (signedOut && s.running) s.stop();
  }, [signedOut]);

  // first run: the guided setup on desktop, else straight to provider setup
  const [setup, setSetup] = useState(setupPending);
  useEffect(() => {
    if (!setup && !hasProvider) setModal("settings", "providers");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (signedOut)
    return (
      <>
        <SignInGate />
        <UpdateModal />
        <Toasts quiet />
      </>
    );

  // Spark Chat: a clean screen of its own, with only what a chat needs
  if (view === "chat")
    return (
      <div className="app-bg flex h-full flex-col overflow-hidden">
        <LiquidGlass />
        <ModHost />
        <Suspense fallback={<div className="flex-1" />}>
          <ChatLite />
        </Suspense>
        <SettingsModal />
        <UpdateModal />
        {setup && <SetupWizard onDone={() => setSetup(false)} />}
        <Toasts quiet={setup} />
      </div>
    );

  return (
    <div className="app-bg flex h-full flex-col overflow-hidden">
      <LayoutMotion />
      <LiquidGlass />
      <ModHost />
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
        {view === "cowork" ? (
          <Suspense fallback={<div className="grid flex-1 place-items-center text-[13px] text-faint">Opening Spark Cowork…</div>}>
            <CoworkPage />
          </Suspense>
        ) : (
        <SplitWorkspace>
          {view === "market" ? (
            <MarketPage />
          ) : view === "buddy" ? (
            <BuddyPage />
          ) : (
            <>
              <TopBar />
              <ChatArea dock={<Composer />}>
                <Thread />
              </ChatArea>
            </>
          )}
        </SplitWorkspace>
        )}
        <TerminalPanel />
        </div>
      </div>
      <Hud />
      <SettingsModal />
      <UsageModal />
      <MissionControl />
      <ResumeCard />
      <CommandPalette />
      <PublishModal />
      <UpdateModal />
      {setup && <SetupWizard onDone={() => setSetup(false)} />}
      <Toasts quiet={setup} />
    </div>
  );
}

/** opening or closing the sidebar or the side panel: what moved glides to its new place */
function LayoutMotion() {
  const shown = useStore((s) => `${s.sidebar}|${!!s.panel}|${s.panel === "preview"}`);
  const full = useBuilder((s) => s.full);
  const layout = `${shown}|${full}`;
  const toggle = useStore((s) => s.toggleSidebar);
  useFlip(layout);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "b") return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);
  return null;
}

function Toasts({ quiet }: { quiet: boolean }) {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  const openTarget = useStore((s) => s.openTarget);
  const plain = toasts.filter((t) => t.kind !== "notice");
  const notices = toasts.filter((t) => t.kind === "notice");
  return (
    <>
      <div className="pointer-events-none fixed bottom-12 left-1/2 z-[80] flex -translate-x-1/2 flex-col items-center gap-2">
        {plain.map((t) => (
          <div
            key={t.id}
            className={cx(
              "fade-in pointer-events-auto flex max-w-md items-center gap-3 rounded-xl border bg-panel px-4 py-2.5 text-[13px] shadow-2xl",
              t.tone === "error" ? "border-bad/30 text-bad-fg" : t.tone === "success" ? "border-ok/25 text-fg" : "border-line-strong text-fg"
            )}
            role="status"
          >
            {t.tone === "success" && <span className="size-1.5 rounded-full bg-ok" />}
            {t.tone === "error" && <span className="size-1.5 rounded-full bg-bad" />}
            <span className="flex-1">{t.text}</span>
            <button onClick={() => dismiss(t.id)} className="text-faint hover:text-fg" aria-label="Dismiss">
              <IconX size={13} />
            </button>
          </div>
        ))}
      </div>

      {/* context-aware notices: bottom-right, click to jump to the session / SparkBuddy */}
      <div className="pointer-events-none fixed bottom-12 right-4 z-[60] flex w-[min(360px,calc(100vw-2rem))] flex-col items-stretch gap-2" aria-live="polite">
        {notices.map((t) => (
          <div key={t.id} data-tone={t.tone} className="notice-toast pointer-events-auto relative flex items-start gap-3 px-3.5 py-3" role="status">
            <span className="grid size-8 flex-none place-items-center rounded-lg border border-line bg-raised">
              {t.icon && t.icon !== "studio" ? <BuddyAvatar icon={t.icon} size={18} /> : <BrandLogo variant="studio" size={18} />}
            </span>
            <button
              className="min-w-0 flex-1 text-left outline-none"
              onClick={() => {
                if (t.target) openTarget(t.target);
                dismiss(t.id);
              }}
              title={t.target ? "Open" : undefined}
            >
              <span className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
                {t.tone === "success" && <span className="size-1.5 flex-none rounded-full bg-ok" />}
                {t.tone === "error" && <span className="size-1.5 flex-none rounded-full bg-bad" />}
                <span className="truncate">{t.title}</span>
              </span>
              <span className="mt-0.5 line-clamp-2 block text-[12px] leading-snug text-muted">{t.text}</span>
              {t.target && <span className="mt-1.5 block text-[11px] font-medium text-faint">Click to open →</span>}
            </button>
            <button onClick={() => dismiss(t.id)} className="-mr-1 -mt-0.5 grid size-6 flex-none place-items-center rounded-md text-faint hover:bg-hover hover:text-fg" aria-label="Dismiss">
              <IconX size={12} />
            </button>
          </div>
        ))}
        {!quiet && <NotificationPrompt />}
      </div>
    </>
  );
}

/** first launch: offer OS notifications once (Enable / Not now are both remembered) */
function NotificationPrompt() {
  const modal = useStore((s) => s.modal);
  const toast = useStore((s) => s.toast);
  const [show, setShow] = useState(() => {
    try {
      return notificationsSupported() && Notification.permission !== "granted" && !localStorage.getItem(NOTIF_PROMPTED_KEY);
    } catch {
      return false;
    }
  });
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setReady(true), 1500);
    return () => window.clearTimeout(t);
  }, []);
  if (!show || !ready || modal) return null;
  const remember = () => {
    try {
      localStorage.setItem(NOTIF_PROMPTED_KEY, "true");
    } catch {
      /* optional */
    }
    setShow(false);
  };
  return (
    <div className="notice-toast pointer-events-auto p-4" role="dialog" aria-label="Enable OS notifications">
      <div className="flex items-start gap-3">
        <span className="grid size-9 flex-none place-items-center rounded-xl border border-line bg-raised">
          <BrandLogo variant="studio" size={20} />
        </span>
        <div className="min-w-0">
          <div className="text-[13.5px] font-medium">Get notified when work finishes</div>
          <p className="mt-1 text-[12px] leading-relaxed text-muted">
            Spark Studio can send desktop notifications when a task or SparkBuddy finishes, needs your approval, or crosses a spend alert — only while you're in another tab or app.
          </p>
        </div>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button size="sm" onClick={remember}>
          Not now
        </Button>
        <Button
          size="sm"
          variant="primary"
          onClick={async () => {
            remember();
            const p = await requestNotifications();
            if (p === "granted") toast("OS notifications are on.", "success");
            else if (p === "denied") toast("Notifications are blocked — allow them in your browser's site settings to turn them on later.", "info");
          }}
        >
          Enable OS Notifications
        </Button>
      </div>
    </div>
  );
}
