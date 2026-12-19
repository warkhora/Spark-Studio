import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyProfileSwitch } from "./state/profiles";
import "./index.css";

// the end of a 1-click connection (Composio) in the web version: the sign-in window closes itself
if (new URLSearchParams(location.search).has("composio_done") && window.opener) window.close();

/** what desktop.html does before the first paint, for the account that is live after a switch */
function applyLook() {
  try {
    const r = document.documentElement;
    const t = localStorage.getItem("spark.v2.theme") || "ash";
    const m = localStorage.getItem("spark.v2.mode") || (t === "light" ? "light" : "dark");
    r.dataset.theme = t;
    r.dataset.mode = m;
    r.dataset.glass = localStorage.getItem("spark.v2.glass") || "on";
    r.dataset.float = localStorage.getItem("spark.v2.float") || "off";
    (localStorage.getItem("spark.v2.themevars") || "").split(";").forEach((d) => {
      const i = d.indexOf(":");
      if (i > 0) r.style.setProperty(d.slice(0, i), d.slice(i + 1));
    });
    r.classList.toggle("dark", m !== "light");
  } catch {
    /* the defaults stay */
  }
}

// an account switch the last page asked for is done before any of the app reads storage
const switching = (() => {
  try {
    return !!(localStorage.getItem("spark.switchTo") || localStorage.getItem("spark.switching"));
  } catch {
    return false;
  }
})();

void (async () => {
  if (switching) {
    await applyProfileSwitch();
    applyLook();
  }
  const [{ default: App }, { ErrorBoundary }] = await Promise.all([import("./App"), import("./ui/ErrorBoundary")]);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>
  );
})();
