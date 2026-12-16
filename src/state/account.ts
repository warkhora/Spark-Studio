/* The Spark account: who is signed in and how sync is going.
   Everything that needs Firebase is in ./cloud, loaded on first use. */

import { create } from "zustand";
import { desktop } from "@/core/platform";
import { freezeStorage, load, remove, save } from "./persist";
import { switchProfileTo, takeSwitchFailure } from "./profiles";

export interface AccountUser {
  uid: string;
  email: string;
  /** Google, or a confirmed address: the Marketplace's admin rights need it */
  emailVerified?: boolean;
  name: string;
  photo: string;
  /** when the account was made */
  created?: number;
  /** signs in with a password (not only Google) */
  password: boolean;
}

export type SyncStatus =
  | "off"
  | "connecting"
  | "syncing"
  | "synced"
  | "offline"
  | "error"
  /** turned off by the user, or the cloud copy was deleted elsewhere */
  | "paused"
  /** this computer's data was synced with another account: ask before adding it to this one */
  | "ask";

interface AccountState {
  status: "signedOut" | "loading" | "signedIn";
  user: AccountUser | null;
  sync: SyncStatus;
  error: string | null;
  lastSynced: number | null;
  /** the account holds encrypted API keys */
  cloudKeys: boolean;
  /** this computer syncs API keys: "locked" = the passphrase was changed elsewhere */
  keys: "off" | "on" | "locked";
}

const PROFILE = "spark.cloud.profile";
const saved = load<AccountUser | null>(PROFILE, null);

export const useAccount = create<AccountState>(() => ({
  status: saved ? "loading" : "signedOut",
  user: saved,
  sync: saved ? "connecting" : "off",
  error: null,
  lastSynced: null,
  cloudKeys: false,
  keys: "off",
}));

/**
 * called by ./cloud when Firebase says who is signed in. Every account has its own workspace on
 * this computer (./profiles): when the account changes, this returns true and the app reloads into
 * the other workspace; the caller must not start anything for the new account in this page.
 */
export function setUser(user: AccountUser | null): boolean {
  if (user) save(PROFILE, user);
  else remove(PROFILE);
  const uid = user?.uid ?? null;
  if (user && takeSwitchFailure(uid)) {
    // the other account's data couldn't be put away: never show it to this one
    remove(PROFILE);
    useAccount.setState({ status: "signedOut", user: null, sync: "off", error: "Spark couldn't make room to keep this account's data apart from the other account on this computer. Free some disk space and sign in again." });
    void cloud()
      .then((c) => c.signOutQuietly())
      .catch(() => undefined);
    return true;
  }
  // the workspace before 7.3.1 belongs to the account it last synced with
  const legacy = load<{ uid?: string } | null>("spark.v2.cloud", null)?.uid;
  if (switchProfileTo(uid, legacy)) {
    freezeStorage();
    useAccount.setState({ status: "loading" });
    return true;
  }
  useAccount.setState(user ? { status: "signedIn", user } : { status: "signedOut", user: null, sync: "off", error: null, lastSynced: null, cloudKeys: false, keys: "off" });
  return false;
}

const cloud = () => import("./cloud");

/** on launch: continue a saved sign-in */
export function startAccount(): void {
  if (!saved) return;
  cloud()
    .then((c) => c.boot())
    .catch(() => useAccount.setState({ sync: "error", error: "Couldn't start cloud sync." }));
}

export const signInWithGoogle = async () => (await cloud()).signInWithGoogle();
export const cancelGoogle = () => void desktop?.cancelAccountSignIn().catch(() => undefined);
export const signIn = async (email: string, password: string) => (await cloud()).signIn(email, password);
export const signUp = async (email: string, password: string) => (await cloud()).signUp(email, password);
export const sendPasswordReset = async (email: string) => (await cloud()).sendPasswordReset(email);
/** `forget`: also forget what was synced (a full reset of the app) */
export async function signOut(forget = false): Promise<void> {
  if (useAccount.getState().status === "signedOut") return;
  await (await cloud()).signOut(forget);
}

export const retrySync = async () => (await cloud()).restart();
export const pauseSync = async () => (await cloud()).pause();
export const resumeSync = async () => (await cloud()).resume();
export const deleteCloudCopy = async () => (await cloud()).deleteCloudCopy();
export const enableKeySync = async (passphrase: string) => (await cloud()).enableKeys(passphrase);
export const disableKeySync = async () => (await cloud()).disableKeys();
