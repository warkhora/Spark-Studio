/* The Spark account: who is signed in and how sync is going.
   Everything that needs Firebase is in ./cloud, loaded on first use. */

import { create } from "zustand";
import { desktop } from "@/core/platform";
import { load, remove, save } from "./persist";

export interface AccountUser {
  uid: string;
  email: string;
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

/** called by ./cloud when Firebase says who is signed in */
export function setUser(user: AccountUser | null) {
  if (user) save(PROFILE, user);
  else remove(PROFILE);
  useAccount.setState(user ? { status: "signedIn", user } : { status: "signedOut", user: null, sync: "off", error: null, lastSynced: null, cloudKeys: false, keys: "off" });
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
