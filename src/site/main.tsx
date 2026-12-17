import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "../index.css";
import "./site.css";
import { Site } from "./Site";

/* /remote: the phone's side of Mobile Remote (loads Firestore only there) */
const RemotePage = lazy(() => import("./RemotePage"));
const remote = location.pathname.replace(/\/+$/, "") === "/remote";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {remote ? (
      <Suspense fallback={null}>
        <RemotePage />
      </Suspense>
    ) : (
      <Site />
    )}
  </StrictMode>
);
