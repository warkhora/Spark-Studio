export const VERSION: string;
export function configure(opts?: { root?: string; stateDir?: string; host?: string }): { root: string; stateFile: string };
export function start(): Promise<void>;
export function stop(): void;
export function handle(route: string, body?: unknown): Promise<unknown>;
