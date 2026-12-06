/* Settings → Account & sync. Optional: everything works signed out. */

import { useState, type FormEvent, type ReactNode } from "react";
import { desktop, isDesktop } from "@/core/platform";
import {
  cancelGoogle,
  deleteCloudCopy,
  disableKeySync,
  enableKeySync,
  pauseSync,
  resumeSync,
  retrySync,
  sendPasswordReset,
  signIn,
  signInWithGoogle,
  signOut,
  signUp,
  useAccount,
  type AccountUser,
  type SyncStatus,
} from "@/state/account";
import { useStore } from "@/state/store";
import { Button, ConfirmDialog, cx, Field, inputCls, Segmented, Toggle } from "../primitives";

const THIS = isDesktop ? "this computer" : "this browser";

export function AccountTab() {
  const user = useAccount((s) => s.user);
  return <div className="p-6">{user ? <SignedIn user={user} /> : <SignedOut />}</div>;
}

/* ---------------- shared ---------------- */

export function Avatar({ user, size }: { user: AccountUser; size: number }) {
  const [broken, setBroken] = useState("");
  const letter = (user.name || user.email || "?").trim().charAt(0).toUpperCase();
  return (
    <span className="grid flex-none place-items-center overflow-hidden rounded-full border border-line-strong bg-raised font-medium text-fg" style={{ width: size, height: size, fontSize: size * 0.44 }} aria-hidden="true">
      {user.photo && broken !== user.photo ? <img src={user.photo} alt="" referrerPolicy="no-referrer" className="size-full object-cover" onError={() => setBroken(user.photo)} /> : letter}
    </span>
  );
}

export const SYNC_LABEL: Record<SyncStatus, string> = {
  off: "Not syncing",
  connecting: "Connecting…",
  syncing: "Syncing…",
  synced: "Synced",
  offline: "Offline",
  error: "Sync problem",
  paused: "Sync paused",
  ask: "Needs your answer",
};

export const syncDot = (s: SyncStatus) => (s === "synced" ? "bg-ok" : s === "error" ? "bg-bad" : s === "ask" || s === "offline" ? "bg-warn" : s === "connecting" || s === "syncing" ? "bg-muted animate-pulse" : "bg-dim");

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

function Note({ tone, children }: { tone: "error" | "ok" | "plain"; children: ReactNode }) {
  return (
    <p role={tone === "error" ? "alert" : "status"} className={cx("text-[12.5px] leading-relaxed", tone === "error" ? "text-bad-fg" : tone === "ok" ? "text-fg" : "text-muted")}>
      {children}
    </p>
  );
}

/** one line each: what goes to the account, what never does */
function WhatSyncs({ keys }: { keys: boolean }) {
  return (
    <dl className="space-y-3 text-[12.5px] leading-relaxed">
      <div>
        <dt className="font-medium text-fg">Kept in your account</dt>
        <dd className="text-faint">
          Your themes and appearance, SparkBuddies, skills, and model and search preferences{keys ? ", plus your API keys, locked with your passphrase" : ""}. SparkBuddies with a schedule arrive paused on
          another computer, so they don't run twice.
        </dd>
      </div>
      <div>
        <dt className="font-medium text-fg">Stays on {THIS}</dt>
        <dd className="text-faint">Conversations, files, connector sign-ins, permission rules, spending and memory{keys ? "" : ", and your API keys"}.</dd>
      </div>
    </dl>
  );
}

/* ---------------- signed out ---------------- */

type Mode = "in" | "up" | "reset";

function SignedOut() {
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
    <div className="max-w-[420px]">
      <h3 className="text-[15px] font-semibold tracking-tight">Take your setup to another computer</h3>
      <p className="mt-1 text-[12.5px] leading-relaxed text-faint">An account is optional. Spark Studio works the same without one, and signing in keeps everything that's already here.</p>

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

      <div className="mt-7 border-t border-line pt-5">
        <WhatSyncs keys={false} />
      </div>
    </div>
  );
}

/* ---------------- signed in ---------------- */

function SignedIn({ user }: { user: AccountUser }) {
  const sync = useAccount((s) => s.sync);
  const error = useAccount((s) => s.error);
  const keys = useAccount((s) => s.keys);
  const toast = useStore((s) => s.toast);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const act = (fn: () => Promise<unknown>) => {
    setBusy(true);
    fn()
      .catch((e: Error) => toast(e.message, "error"))
      .finally(() => setBusy(false));
  };
  const on = sync !== "paused" && sync !== "off";

  return (
    <div className="max-w-[560px] space-y-6">
      <div className="flex items-center gap-3.5">
        <Avatar user={user} size={44} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14.5px] font-medium">{user.name || user.email}</div>
          {user.name && <div className="truncate text-[12px] text-faint">{user.email}</div>}
        </div>
        <Button disabled={busy} onClick={() => act(() => signOut())}>
          Sign out
        </Button>
      </div>

      {sync === "ask" ? (
        <div className="rounded-xl border border-warn/30 px-4 py-4">
          <div className="text-[13.5px] font-medium">Add what's on {THIS} to this account?</div>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">The themes, SparkBuddies and skills here were last synced with a different account. Nothing is shared until you choose.</p>
          <div className="mt-3 flex gap-2">
            <Button variant="primary" size="sm" disabled={busy} onClick={() => act(resumeSync)}>
              Add and sync
            </Button>
            <Button size="sm" disabled={busy} onClick={() => act(() => signOut())}>
              Sign out instead
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="space-y-3 border-y border-line py-4">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[13.5px] font-medium">
                  <span className={cx("size-1.5 flex-none rounded-full", syncDot(sync))} />
                  <span role="status">{SYNC_LABEL[sync]}</span>
                </div>
                <div className={cx("mt-0.5 text-[12px] leading-relaxed", sync === "error" ? "text-bad-fg" : "text-faint")}>
                  {error ?? (sync === "offline" ? "Changes you make now are sent when you're back online." : sync === "paused" ? `Changes stay on ${THIS}.` : "Changes reach your other computers right away.")}
                </div>
              </div>
              <div className="flex flex-none items-center gap-3">
                {sync === "error" && (
                  <Button size="sm" disabled={busy} onClick={() => act(retrySync)}>
                    Try again
                  </Button>
                )}
                <Toggle checked={on} onChange={(v) => act(v ? resumeSync : pauseSync)} label="Sync" />
              </div>
            </div>
          </div>

          <KeySync />
          <WhatSyncs keys={keys === "on"} />

          <div className="flex items-start justify-between gap-6 border-t border-line pt-5">
            <div className="max-w-md">
              <div className="text-[13.5px] font-medium">Delete cloud copy</div>
              <div className="mt-0.5 text-[12px] text-faint">Removes everything Spark Studio stored in your account and pauses sync on all your computers.</div>
            </div>
            <Button variant="danger" disabled={busy} onClick={() => setConfirm(true)}>
              Delete…
            </Button>
          </div>
        </>
      )}
      <ConfirmDialog
        open={confirm}
        title="Delete your cloud copy?"
        body="Your themes, SparkBuddies, skills and preferences are removed from your account. What's on your computers stays."
        confirmLabel="Delete cloud copy"
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          act(deleteCloudCopy);
        }}
      />
    </div>
  );
}

function KeySync() {
  const keys = useAccount((s) => s.keys);
  const stored = useAccount((s) => s.cloudKeys);
  const live = useAccount((s) => s.sync === "synced" || s.sync === "syncing");
  const toast = useStore((s) => s.toast);
  const [open, setOpen] = useState(false);
  const [pass, setPass] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const close = () => {
    setOpen(false);
    setPass("");
    setAgain("");
    setError("");
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!stored && pass.length < 12) return setError("Use at least 12 characters. A few unrelated words work well.");
    if (!stored && pass !== again) return setError("The two passphrases don't match.");
    setBusy(true);
    setError("");
    try {
      await enableKeySync(pass);
      close();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  };
  const toggle = (v: boolean) => {
    if (v) return setOpen(true);
    if (open) return close();
    disableKeySync()
      .then(() => toast("API keys are no longer synced. The encrypted copy is being removed from your account."))
      .catch((err: Error) => toast(err.message, "error"));
  };

  return (
    <div>
      <div className="flex items-start justify-between gap-6">
        <div className="max-w-md">
          <div className="text-[13.5px] font-medium">Sync API keys</div>
          <div className="mt-0.5 text-[12px] leading-relaxed text-faint">
            {keys === "locked"
              ? "The passphrase was changed on another computer. Turn this on again and enter the new one."
              : keys === "on"
                ? "Encrypted here with your passphrase before they're sent. Turning this off removes them from your account."
                : "Off: your keys never leave this computer. Turn it on to encrypt them with a passphrase only you know."}
          </div>
        </div>
        <div className={cx("flex-none pt-0.5", !live && "pointer-events-none opacity-40")} inert={!live}>
          <Toggle checked={keys === "on" || open} onChange={toggle} label="Sync API keys" />
        </div>
      </div>
      {open && keys !== "on" && (
        <form onSubmit={submit} className="mt-4 space-y-3.5 rounded-xl border border-line px-4 py-4">
          <Field label={stored ? "The passphrase you chose on your other computer" : "Choose a passphrase"} hint={stored ? "If both computers have a key for the same provider, the one in your account is used." : "It isn't stored in your account and can't be recovered. You'll need it on each computer."}>
            <input className={inputCls} type="password" autoComplete="off" autoFocus required value={pass} onChange={(e) => setPass(e.target.value)} />
          </Field>
          {!stored && (
            <Field label="Type it again">
              <input className={inputCls} type="password" autoComplete="off" required value={again} onChange={(e) => setAgain(e.target.value)} />
            </Field>
          )}
          {error && <Note tone="error">{error}</Note>}
          <div className="flex gap-2">
            <Button type="submit" variant="primary" size="sm" disabled={busy}>
              {busy ? "One moment…" : stored ? "Unlock keys" : "Encrypt and sync"}
            </Button>
            <Button size="sm" type="button" onClick={close}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
