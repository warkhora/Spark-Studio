/* GitHub REST client (browser → api.github.com directly; the API sends CORS
   headers, so the personal access token never passes through Spark's servers). */

import { xfetch } from "../platform";
import { composioFetch } from "./composio";
import { viaComposio, type GithubConfig } from "./types";

const API = "https://api.github.com";

export class GithubError extends Error {}

async function gh<T>(cfg: GithubConfig, path: string, init: RequestInit & { accept?: string } = {}, signal?: AbortSignal): Promise<T> {
  const composio = viaComposio(cfg);
  if (!composio && !cfg.token.trim()) throw new GithubError("GitHub isn't connected — press Connect in Settings → Connectors.");
  const headers: Record<string, string> = {
    accept: init.accept ?? "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    ...(init.body ? { "content-type": "application/json" } : {}),
  };
  const res = composio
    ? await composioFetch(cfg.composioId!, `${API}${path}`, { ...init, signal, headers })
    : await xfetch(`${API}${path}`, { ...init, signal, headers: { ...headers, authorization: `Bearer ${cfg.token.trim()}` } });
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 300);
    try {
      msg = JSON.parse(text).message ?? msg;
    } catch {
      /* raw text */
    }
    const hint = res.status === 401 ? " (token invalid or expired)" : res.status === 403 ? " (token lacks permission, or rate-limited)" : res.status === 404 ? " (not found — or the token can't see it)" : "";
    throw new GithubError(`GitHub ${res.status}: ${msg}${hint}`);
  }
  const type = res.headers.get("content-type") ?? "";
  return (type.includes("json") ? JSON.parse(text) : text) as T;
}

const seg = (p: string) => p.split("/").filter(Boolean).map(encodeURIComponent).join("/");

/** owner/repo from args, falling back to the configured default */
export function resolveRepo(cfg: GithubConfig, owner?: unknown, repo?: unknown): { owner: string; repo: string } {
  let o = typeof owner === "string" ? owner.trim() : "";
  let r = typeof repo === "string" ? repo.trim() : "";
  if (r.includes("/") && !o) [o, r] = r.split("/", 2);
  if ((!o || !r) && cfg.defaultRepo.includes("/")) {
    const [dO, dR] = cfg.defaultRepo.trim().split("/", 2);
    o ||= dO;
    r ||= dR;
  }
  if (!o || !r) throw new GithubError("Which repository? Pass owner and repo (or set a default repo in Settings → Connectors → GitHub).");
  return { owner: o, repo: r };
}

export async function whoami(cfg: GithubConfig, signal?: AbortSignal) {
  return gh<{ login: string; name?: string }>(cfg, "/user", {}, signal);
}

export async function listRepos(cfg: GithubConfig, signal?: AbortSignal): Promise<string> {
  type R = { full_name: string; private: boolean; default_branch: string; description: string | null; updated_at: string };
  const repos = await gh<R[]>(cfg, "/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member", {}, signal);
  if (!repos.length) return "No repositories visible to this token.";
  return repos
    .slice(0, 100)
    .map((r) => `${r.full_name}${r.private ? " (private)" : ""} · default ${r.default_branch} · updated ${r.updated_at.slice(0, 10)}${r.description ? ` — ${r.description}` : ""}`)
    .join("\n");
}

export async function readFile(cfg: GithubConfig, owner: string, repo: string, path: string, ref?: string, signal?: AbortSignal): Promise<string> {
  const q = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const r = await gh<unknown>(cfg, `/repos/${seg(owner)}/${seg(repo)}/contents/${seg(path)}${q}`, { accept: "application/vnd.github.raw+json" }, signal);
  if (Array.isArray(r)) {
    return `${path || "/"} is a directory:\n${(r as { name: string; type: string; size: number }[]).map((e) => (e.type === "dir" ? `${e.name}/` : `${e.name}  (${e.size} bytes)`)).join("\n")}`;
  }
  if (typeof r !== "string") return JSON.stringify(r, null, 1).slice(0, 40_000);
  return r.length > 60_000 ? `${r.slice(0, 60_000)}\n… [truncated, ${r.length.toLocaleString()} chars total]` : r;
}

export async function searchCode(cfg: GithubConfig, query: string, repo?: string, signal?: AbortSignal): Promise<string> {
  type Hit = { path: string; repository: { full_name: string }; html_url: string; text_matches?: { fragment: string }[] };
  const q = `${query}${repo ? ` repo:${repo}` : cfg.defaultRepo.includes("/") && !/\brepo:/.test(query) ? ` repo:${cfg.defaultRepo.trim()}` : ""}`;
  const r = await gh<{ total_count: number; items: Hit[] }>(cfg, `/search/code?per_page=20&q=${encodeURIComponent(q)}`, { accept: "application/vnd.github.text-match+json" }, signal);
  if (!r.items.length) return `No code matches for "${q}".`;
  return [
    `${r.total_count} matches for "${q}" (showing ${r.items.length}):`,
    ...r.items.map((h) => `- ${h.repository.full_name}/${h.path}\n  ${h.html_url}${h.text_matches?.[0] ? `\n  …${h.text_matches[0].fragment.replace(/\s+/g, " ").slice(0, 200)}…` : ""}`),
  ].join("\n");
}

async function defaultBranch(cfg: GithubConfig, owner: string, repo: string, signal?: AbortSignal) {
  return (await gh<{ default_branch: string }>(cfg, `/repos/${seg(owner)}/${seg(repo)}`, {}, signal)).default_branch;
}

async function headSha(cfg: GithubConfig, owner: string, repo: string, branch: string, signal?: AbortSignal) {
  const r = await gh<{ object: { sha: string } }>(cfg, `/repos/${seg(owner)}/${seg(repo)}/git/ref/heads/${seg(branch)}`, {}, signal);
  return r.object.sha;
}

export async function createBranch(cfg: GithubConfig, owner: string, repo: string, branch: string, from?: string, signal?: AbortSignal): Promise<string> {
  const base = from?.trim() || (await defaultBranch(cfg, owner, repo, signal));
  const sha = await headSha(cfg, owner, repo, base, signal);
  await gh(cfg, `/repos/${seg(owner)}/${seg(repo)}/git/refs`, { method: "POST", body: JSON.stringify({ ref: `refs/heads/${branch}`, sha }) }, signal);
  return `Created branch ${branch} from ${base} (${sha.slice(0, 7)}) in ${owner}/${repo}.`;
}

export interface CommitFile {
  path: string;
  content?: string;
  /** true = delete the file */
  delete?: boolean;
}

/** one commit with many files via the Git Data API (blobs inline in the tree) */
export async function commitFiles(cfg: GithubConfig, owner: string, repo: string, branch: string, message: string, files: CommitFile[], signal?: AbortSignal): Promise<string> {
  if (!files.length) throw new GithubError("commit needs at least one file.");
  const base = `/repos/${seg(owner)}/${seg(repo)}`;
  const parent = await headSha(cfg, owner, repo, branch, signal);
  const commit = await gh<{ tree: { sha: string } }>(cfg, `${base}/git/commits/${parent}`, {}, signal);
  const tree = await gh<{ sha: string }>(
    cfg,
    `${base}/git/trees`,
    {
      method: "POST",
      body: JSON.stringify({
        base_tree: commit.tree.sha,
        tree: files.map((f) => (f.delete ? { path: f.path, mode: "100644", type: "blob", sha: null } : { path: f.path, mode: "100644", type: "blob", content: f.content ?? "" })),
      }),
    },
    signal
  );
  const created = await gh<{ sha: string; html_url: string }>(cfg, `${base}/git/commits`, { method: "POST", body: JSON.stringify({ message, tree: tree.sha, parents: [parent] }) }, signal);
  await gh(cfg, `${base}/git/refs/heads/${seg(branch)}`, { method: "PATCH", body: JSON.stringify({ sha: created.sha }) }, signal);
  return `Committed ${files.length} file(s) to ${owner}/${repo}@${branch}: ${created.sha.slice(0, 7)} “${message.split("\n")[0]}”\n${created.html_url}`;
}

export async function createPullRequest(cfg: GithubConfig, owner: string, repo: string, title: string, body: string, head: string, base?: string, signal?: AbortSignal): Promise<string> {
  const into = base?.trim() || (await defaultBranch(cfg, owner, repo, signal));
  const pr = await gh<{ number: number; html_url: string }>(cfg, `/repos/${seg(owner)}/${seg(repo)}/pulls`, { method: "POST", body: JSON.stringify({ title, body, head, base: into }) }, signal);
  return `Opened pull request #${pr.number} (${head} → ${into}): ${pr.html_url}`;
}
