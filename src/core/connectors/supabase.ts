/* Supabase client over PostgREST (browser → <project>.supabase.co directly;
   Supabase sends CORS headers, so the key stays in the user's browser). */

import { xfetch } from "../platform";
import type { SupabaseConfig } from "./types";

export class SupabaseError extends Error {}

const OPS = /^(eq|neq|gt|gte|lt|lte|like|ilike|is|in|cs|cd|ov|fts|plfts|phfts|wfts|not\.[a-z]+)\./;

/** SQL for the helper function behind supabase_run_sql (callable by service_role only) */
export const SQL_FUNCTION_TEMPLATE = (name: string) => `create or replace function public.${name}(query text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare result jsonb;
begin
  if query ~* '^\\s*(select|with)\\s' then
    execute format('select coalesce(jsonb_agg(t), ''[]''::jsonb) from (%s) t', query) into result;
  else
    execute query;
    result := jsonb_build_object('ok', true);
  end if;
  return result;
end $$;

revoke all on function public.${name}(text) from public, anon, authenticated;
grant execute on function public.${name}(text) to service_role;`;

function base(cfg: SupabaseConfig): string {
  const u = cfg.url.trim().replace(/\/+$/, "");
  if (!/^https:\/\/[\w.-]+$/.test(u)) throw new SupabaseError("Supabase isn't configured — add your Project URL (https://<ref>.supabase.co) in Settings → Connectors.");
  if (!cfg.key.trim()) throw new SupabaseError("Supabase isn't configured — add an anon or service-role key in Settings → Connectors.");
  return u;
}

async function sb<T>(cfg: SupabaseConfig, path: string, init: RequestInit & { prefer?: string; accept?: string } = {}, signal?: AbortSignal): Promise<T> {
  const key = cfg.key.trim();
  const res = await xfetch(`${base(cfg)}${path}`, {
    ...init,
    signal,
    headers: {
      apikey: key,
      authorization: `Bearer ${key}`,
      accept: init.accept ?? "application/json",
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(init.prefer ? { prefer: init.prefer } : {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 400);
    try {
      const j = JSON.parse(text);
      msg = [j.message, j.details, j.hint].filter(Boolean).join(" — ") || msg;
    } catch {
      /* raw */
    }
    throw new SupabaseError(`Supabase ${res.status}: ${msg}`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

const ident = (s: unknown, what: string) => {
  const v = typeof s === "string" ? s.trim() : "";
  if (!/^[A-Za-z_][\w$]*(\.[A-Za-z_][\w$]*)?$/.test(v)) throw new SupabaseError(`Invalid ${what} name "${v}".`);
  return v;
};

/** {col: value | "op.value"} → PostgREST query params */
function filterParams(raw: unknown): URLSearchParams {
  const p = new URLSearchParams();
  if (!raw || typeof raw !== "object") return p;
  for (const [col, v] of Object.entries(raw as Record<string, unknown>)) {
    ident(col, "column");
    const s = v === null ? "is.null" : typeof v === "string" && OPS.test(v) ? v : `eq.${String(v)}`;
    p.append(col, s);
  }
  return p;
}

const show = (rows: unknown) => {
  const s = JSON.stringify(rows, null, 1);
  return s.length > 30_000 ? `${s.slice(0, 30_000)}\n… [truncated]` : s;
};

export async function listTables(cfg: SupabaseConfig, signal?: AbortSignal): Promise<string> {
  try {
    const spec = await sb<{ definitions?: Record<string, { properties?: Record<string, { type?: string; format?: string }> }> }>(cfg, "/rest/v1/", { accept: "application/openapi+json" }, signal);
    const defs = Object.entries(spec?.definitions ?? {});
    if (!defs.length) return "No tables or views are exposed through the API for this key.";
    return defs
      .map(([name, d]) => `${name}(${Object.entries(d.properties ?? {}).map(([c, t]) => `${c} ${t.format ?? t.type ?? ""}`.trim()).join(", ")})`)
      .join("\n");
  } catch (e) {
    throw new SupabaseError(`${(e as Error).message}\nThe schema listing may be disabled for this key — try a service-role key, or query a known table directly.`);
  }
}

export async function queryTable(cfg: SupabaseConfig, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
  const table = ident(args.table, "table");
  const p = filterParams(args.filters);
  p.set("select", typeof args.select === "string" && args.select.trim() ? args.select.trim() : "*");
  if (typeof args.order === "string" && args.order.trim()) p.set("order", args.order.trim());
  p.set("limit", String(Math.min(1000, Math.max(1, Number(args.limit) || 50))));
  const rows = await sb<unknown[]>(cfg, `/rest/v1/${table}?${p}`, {}, signal);
  return `${rows.length} row(s) from ${table}:\n${show(rows)}`;
}

export async function mutateTable(cfg: SupabaseConfig, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
  const table = ident(args.table, "table");
  const op = String(args.operation ?? "");
  const match = filterParams(args.match);
  const payload = args.payload;
  if ((op === "update" || op === "delete") && ![...match.keys()].length) throw new SupabaseError(`${op} needs a non-empty match filter (refusing to touch every row).`);
  if ((op === "insert" || op === "upsert" || op === "update") && (payload == null || typeof payload !== "object")) throw new SupabaseError(`${op} needs a payload object (or array of objects for insert/upsert).`);
  const q = [...match.keys()].length ? `?${match}` : "";
  const init: RequestInit & { prefer?: string } =
    op === "insert"
      ? { method: "POST", body: JSON.stringify(payload), prefer: "return=representation" }
      : op === "upsert"
        ? { method: "POST", body: JSON.stringify(payload), prefer: "resolution=merge-duplicates,return=representation" }
        : op === "update"
          ? { method: "PATCH", body: JSON.stringify(payload), prefer: "return=representation" }
          : op === "delete"
            ? { method: "DELETE", prefer: "return=representation" }
            : (() => {
                throw new SupabaseError('operation must be "insert", "upsert", "update" or "delete".');
              })();
  const rows = await sb<unknown[]>(cfg, `/rest/v1/${table}${q}`, init, signal);
  return `${op} on ${table}: ${Array.isArray(rows) ? rows.length : 0} row(s) affected.\n${show(rows)}`;
}

export async function runSql(cfg: SupabaseConfig, query: string, signal?: AbortSignal): Promise<string> {
  const fn = ident(cfg.sqlFunction || "exec_sql", "SQL function");
  try {
    const r = await sb<unknown>(cfg, `/rest/v1/rpc/${fn}`, { method: "POST", body: JSON.stringify({ query }) }, signal);
    return show(r);
  } catch (e) {
    const m = (e as Error).message;
    if (/404|PGRST202|Could not find the function/i.test(m))
      throw new SupabaseError(`The SQL endpoint isn't set up: create the function "${fn}" (Settings → Connectors → Supabase shows the SQL) and use a service-role key.`);
    throw e;
  }
}

export async function testSupabase(cfg: SupabaseConfig, signal?: AbortSignal): Promise<string> {
  const list = await listTables(cfg, signal).catch(async (e) => {
    // the key works even if schema listing is disabled
    await sb(cfg, "/rest/v1/rpc/__spark_ping__", { method: "POST", body: "{}" }, signal).catch((err: Error) => {
      if (!/404|PGRST202|Could not find/i.test(err.message)) throw e;
    });
    return "";
  });
  const n = list ? list.split("\n").length : 0;
  return n ? `Connected · ${n} tables/views visible` : "Connected (schema listing unavailable for this key)";
}
