/* The page electron/account.cjs opens in the system browser: Google sign-in, then the
   credential goes to the desktop app. Nothing is kept in the browser. */

import { initializeApp } from "firebase/app";
import { browserPopupRedirectResolver, connectAuthEmulator, GoogleAuthProvider, initializeAuth, inMemoryPersistence, signInWithPopup } from "firebase/auth";

const el = (id: string) => document.getElementById(id)!;
const go = el("go") as HTMLButtonElement;

function fail(text: string) {
  el("error").textContent = text;
  el("error").hidden = !text;
  go.disabled = false;
}

const GONE = "This sign-in page has expired. Go back to Spark Studio and start again.";

async function main() {
  const { emulator, ...config } = await (await fetch("config")).json();
  const auth = initializeAuth(initializeApp(config), { persistence: inMemoryPersistence, popupRedirectResolver: browserPopupRedirectResolver });
  if (emulator) connectAuthEmulator(auth, emulator, { disableWarnings: true });
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });

  go.disabled = false;
  go.onclick = async () => {
    fail("");
    go.disabled = true;
    let credential;
    try {
      credential = GoogleAuthProvider.credentialFromResult(await signInWithPopup(auth, provider));
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return fail("The Google window was closed before you finished.");
      if (code === "auth/popup-blocked") return fail("Your browser blocked the Google window. Allow pop-ups for this page and try again.");
      if (code === "auth/network-request-failed") return fail("Couldn't reach Google. Check your internet connection.");
      if (code === "auth/unauthorized-domain") return fail("Google sign-in isn't allowed from this address. In Firebase → Authentication → Settings → Authorized domains, make sure localhost is listed.");
      return fail((e as Error).message);
    }
    try {
      const res = await fetch("done", { method: "POST", mode: "same-origin", credentials: "omit", headers: { "content-type": "application/json" }, body: JSON.stringify({ idToken: credential?.idToken, accessToken: credential?.accessToken }) });
      if (!res.ok) throw new Error();
    } catch {
      go.hidden = true;
      return fail(GONE);
    }
    go.hidden = true;
    el("title").textContent = "You're signed in";
    el("text").textContent = "Spark Studio has taken over. This tab closes by itself; if it doesn't, you can close it.";
    // a tab the browser opened for an app may close itself; one it doesn't allow simply stays
    setTimeout(() => window.close(), 1200);
  };
}

main().catch(() => fail(GONE));
