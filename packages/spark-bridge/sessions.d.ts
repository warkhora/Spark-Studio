import type { ChatMsg, Mode, UiMessage } from "@/core/types";

export interface SharedMeta {
  id: string;
  title: string;
  mode: Mode;
  /** the folder it works in */
  cwd: string | null;
  /** where it was started */
  source: "cli" | "app";
  /** who changed it last */
  by: "cli" | "app";
  status: "running" | "idle";
  pid?: number;
  createdAt: number;
  updatedAt: number;
  turns: number;
}
export interface SharedSession extends Omit<SharedMeta, "turns" | "by" | "source"> {
  source?: "cli" | "app";
  by?: "cli" | "app";
  messages: UiMessage[];
  history: ChatMsg[];
}
export const HOME: string;
export function working(meta: SharedMeta | SharedSession | null | undefined): boolean;
export function list(): SharedMeta[];
export function read(id: string): SharedSession | null;
export function write(session: SharedSession, by: "cli" | "app"): SharedMeta;
export function remove(id: string): void;
export function watch(mine: "cli" | "app", onChange: (changed: SharedMeta[]) => void): () => void;
