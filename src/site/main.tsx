import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "../index.css";
import "./site.css";
import { Site } from "./Site";

/* /remote: the phone's side of Mobile Remote (loads Firestore only there) */
const RemotePage = lazy(() => import("./RemotePage"));
/* /chat: Spark Chat, behind sign-in (loads the chat, the store and Firebase only there) */
const ChatPage = lazy(() => import("./ChatPage"));
const path = location.pathname.replace(/\/+$/, "");
const remote = path === "/remote";
const chat = path === "/chat";

void (async () => {
  // as in the desktop app (src/main.tsx): an account switch the last page asked for is done
  // before any of the chat reads storage
  if (chat) {
    const p = await import("@/state/profiles");
    const pending = (() => {
      try {
        return !!(localStorage.getItem("spark.switchTo") || localStorage.getItem("spark.switching"));
      } catch {
        return false;
      }
    })();
    if (pending) await p.applyProfileSwitch();
  }
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      {remote || chat ? (
        <Suspense fallback={null}>{remote ? <RemotePage /> : <ChatPage />}</Suspense>
      ) : (
        <Site />
      )}
    </StrictMode>
  );
})();
