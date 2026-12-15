/* Settings → Account & sync. */

import { useState, type FormEvent } from "react";
import { isDesktop } from "@/core/platform";
import {
  deleteCloudCopy,
  disableKeySync,
  enableKeySync,
  pauseSync,
  resumeSync,
  retrySync,
  signOut,
  useAccount,
  type AccountUser,
  type SyncStatus,
} from "@/state/account";
import { useStore } from "@/state/store";
import { Button, ConfirmDialog, cx, Field, inputCls, Toggle } from "../primitives";
import { Note } from "../SignIn";

const THIS = isDesktop ? "this computer" : "this browser";

export function AccountTab() {
  const user = useAccount((s) => s.user);
  return <div className="p-6">{user && <SignedIn user={user} />}</div>;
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

/** one line each: what goes to the account, what never does */
function WhatSyncs({ keys }: { keys: boolean }) {
  return (
    <dl className="space-y-3 text-[12.5px] leading-relaxed">
      <div>
        <dt className="font-medium text-fg">Kept in your account</dt>
        <dd className="text-faint">
          Your themes and appearance, SparkBuddies, skills and macros, usage totals, and model and search preferences{keys ? ", plus your API keys, locked with your passphrase" : ""}. SparkBuddies with a schedule arrive paused on
          another computer, so they don't run twice.
        </dd>
      </div>
      <div>
        <dt className="font-medium text-fg">Stays on {THIS}</dt>
        <dd className="text-faint">Conversations, files, connector sign-ins, permission rules, your budget and memory{keys ? "" : ", and your API keys"}.</dd>
      </div>
    </dl>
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
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">The themes, SparkBuddies, skills and Spark Cowork files here were last synced with a different account. Nothing is shared until you choose.</p>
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
