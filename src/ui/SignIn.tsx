/* Spark Studio asks who you are before it opens. A sign-in is remembered, and works offline. */

import { useState, type FormEvent, type ReactNode } from "react";
import { desktop } from "@/core/platform";
import { cancelGoogle, sendPasswordReset, signIn, signInWithGoogle, signUp } from "@/state/account";
import { BrandLogo } from "./BrandLogo";
import { Button, cx, Field, inputCls, Segmented } from "./primitives";

/** covers the whole window until someone signs in */
export function SignInGate({
  title = "Sign in to Spark Studio",
  blurb = "Your themes, SparkBuddies, skills, preferences and Spark Chat conversations follow you to your other computers. Workspace conversations, files and API keys stay on this one.",
}: { title?: string; blurb?: ReactNode } = {}) {
  return (
    <div className="app-bg fixed inset-0 z-40 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="sign-in-title">
      <div className="grid min-h-full place-items-center p-6">
        <div className="modal-panel fade-in w-full max-w-[420px] border border-line-strong bg-panel px-8 pb-8 pt-7">
          <BrandLogo variant="studio" size={52} className="-ml-1.5" />
          <h1 id="sign-in-title" className="mt-3 text-[20px] font-semibold tracking-tight">
            {title}
          </h1>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{blurb}</p>
          <SignInForm />
        </div>
      </div>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.2C12.4 13.7 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M47 24.6c0-1.6-.1-3.1-.4-4.6H24v9h12.9c-.6 3-2.2 5.5-4.7 7.2l7.6 5.9C44.4 38 47 31.8 47 24.6z" />
      <path fill="#FBBC05" d="M10.5 28.6a14.5 14.5 0 0 1 0-9.2l-7.9-6.2a24 24 0 0 0 0 21.6l7.9-6.2z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.8 2.3-8.3 2.3-6.3 0-11.6-4.2-13.5-9.9l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}

export function Note({ tone, children }: { tone: "error" | "ok" | "plain"; children: ReactNode }) {
  return (
    <p role={tone === "error" ? "alert" : "status"} className={cx("text-[12.5px] leading-relaxed", tone === "error" ? "text-bad-fg" : tone === "ok" ? "text-fg" : "text-muted")}>
      {children}
    </p>
  );
}

type Mode = "in" | "up" | "reset";

function SignInForm() {
  const [mode, setMode] = useState<Mode>("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"google" | "form" | null>(null);
  const [error, setError] = useState("");
  const [sentTo, setSentTo] = useState("");

  const to = (m: Mode) => {
    setMode(m);
    setError("");
    setSentTo("");
  };
  const go = async (what: "google" | "form", fn: () => Promise<unknown>) => {
    setBusy(what);
    setError("");
    setSentTo("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
    // a Google sign-in started again takes over from the one it cancelled
    setBusy((b) => (b === what ? null : b));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (mode === "reset")
      void go("form", async () => {
        await sendPasswordReset(email);
        setSentTo(email.trim());
      });
    else void go("form", () => (mode === "in" ? signIn(email, password) : signUp(email, password)));
  };

  return (
    <>
      {busy === "google" && desktop ? (
        <div className="mt-5 rounded-xl border border-line px-4 py-4">
          <Note tone="ok">Finish signing in with Google in your web browser.</Note>
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={cancelGoogle}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <>
          {mode !== "reset" && (
            <>
              <Button className="mt-5 h-9.5 w-full" disabled={!!busy} onClick={() => void go("google", signInWithGoogle)}>
                <GoogleMark /> Continue with Google
              </Button>
              <div className="my-5 flex items-center gap-3 text-[11.5px] text-dim">
                <span className="h-px flex-1 bg-line" />
                or use your email
                <span className="h-px flex-1 bg-line" />
              </div>
              <Segmented
                value={mode}
                onChange={to}
                options={[
                  { value: "in", label: "Sign in" },
                  { value: "up", label: "Create account" },
                ]}
              />
            </>
          )}
          <form onSubmit={submit} className={cx("space-y-3.5", mode === "reset" ? "mt-5" : "mt-4")}>
            <Field label="Email">
              <input className={inputCls} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            {mode !== "reset" && (
              <Field label="Password" hint={mode === "up" ? "At least 6 characters." : undefined}>
                <input
                  className={inputCls}
                  type="password"
                  autoComplete={mode === "in" ? "current-password" : "new-password"}
                  required
                  minLength={mode === "up" ? 6 : undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
            )}
            {error && <Note tone="error">{error}</Note>}
            {sentTo && <Note tone="ok">If {sentTo} has an account, an email with a reset link is on its way. Check spam too.</Note>}
            <div className="flex items-center gap-3 pt-0.5">
              <Button type="submit" variant="primary" disabled={!!busy}>
                {busy === "form" ? "One moment…" : mode === "in" ? "Sign in" : mode === "up" ? "Create account" : "Send reset link"}
              </Button>
              {mode === "in" && (
                <button type="button" onClick={() => to("reset")} className="text-[12.5px] text-faint hover:text-fg">
                  Forgot password?
                </button>
              )}
              {mode === "reset" && (
                <button type="button" onClick={() => to("in")} className="text-[12.5px] text-faint hover:text-fg">
                  Back to sign in
                </button>
              )}
            </div>
          </form>
        </>
      )}
    </>
  );
}
