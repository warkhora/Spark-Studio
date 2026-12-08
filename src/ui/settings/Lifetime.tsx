import { useMemo, useState } from "react";
import { summarize, type Share } from "@/core/lifetime";
import { formatUsd, money } from "@/core/pricing";
import { formatModelDisplayName } from "@/core/providers";
import { useAccount } from "@/state/account";
import { allOf, useLifetime } from "@/state/lifetime";
import { useStore } from "@/state/store";
import { BuddyAvatar } from "../BrandLogo";
import { IconChat, IconCode, IconUsers } from "../icons";
import { formatTokens } from "../primitives";

const MODES: Record<string, { label: string; icon: typeof IconCode | null }> = {
  code: { label: "Code", icon: IconCode },
  chat: { label: "Chat", icon: IconChat },
  cowork: { label: "Cowork", icon: IconUsers },
  buddy: { label: "SparkBuddy", icon: null },
};

const date = (t: number) => new Date(t).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" });
const tokensOf = (s: Share) => s.in + s.out;
const times = (n: number) => `${n.toLocaleString()} ${n === 1 ? "request" : "requests"}`;

/** everything ever used, on all of the account's computers */
export function Lifetime() {
  const mine = useLifetime((s) => s.mine);
  const others = useLifetime((s) => s.others);
  const created = useAccount((s) => s.user?.created);
  const sum = useMemo(() => summarize(allOf({ mine, others })), [mine, others]);
  const computers = 1 + Object.values(others).filter((o) => o.rows.length).length;
  const top = sum.models[0];
  const leader = sum.modes[0];
  const buddy = sum.buddies[0];

  return (
    <section aria-labelledby="lifetime" className="border-b border-line pb-6">
      <div className="flex items-baseline justify-between gap-4">
        <h3 id="lifetime" className="text-[13.5px] font-medium">
          All time
        </h3>
        <span className="text-[12px] text-faint">
          {created ? `Since your account was made on ${date(created)}` : `Since ${date(sum.since)}`}
          {computers > 1 && `, on ${computers} computers`}
        </span>
      </div>

      <dl className="mt-3 grid grid-cols-[1.35fr_1fr_1fr_1fr] gap-4">
        <Figure label="Spent" value={money(sum.cost)} big />
        <Figure label="Tokens in" value={formatTokens(sum.in)} />
        <Figure label="Tokens out" value={formatTokens(sum.out)} />
        <Figure label="Requests" value={sum.requests.toLocaleString()} />
      </dl>

      {!top ? (
        <p className="mt-4 text-[12.5px] text-faint">Nothing yet. What you use in Code, Chat, Cowork and SparkBuddy adds up here.</p>
      ) : (
        <>
          <div className="mt-5 grid gap-x-8 gap-y-6 sm:grid-cols-2">
            <Ranking
              title="Where it went"
              lead={leader.cost > 0 ? `${MODES[leader.id].label} spent the most: ${Math.round((leader.cost / sum.cost) * 100)}%.` : `${MODES[leader.id].label} was used the most.`}
              rows={sum.modes}
              name={(r) => {
                const m = MODES[r.id];
                return (
                  <>
                    {m.icon ? <m.icon size={13} className="flex-none text-faint" /> : <BuddyAvatar icon="spark" size={13} />}
                    {m.label}
                  </>
                );
              }}
            />
            <Ranking title="Most used model" lead={`${formatModelDisplayName(top.id)}, ${times(top.requests)}.`} rows={sum.models} name={(r) => formatModelDisplayName(r.id)} hint={(r) => r.id} />
          </div>
          {buddy && (
            <div className="mt-6">
              <Ranking
                title="SparkBuddies"
                lead={sum.buddies.length > 1 ? `${buddy.name} ${buddy.cost > 0 ? "spent" : "was used"} the most.` : undefined}
                rows={sum.buddies}
                name={(r) => (
                  <>
                    <BuddyAvatar icon={r.icon} size={14} />
                    <span className="truncate">{r.name}</span>
                  </>
                )}
              />
            </div>
          )}
          <button onClick={() => useStore.getState().setModal("usage")} className="mt-4 text-[12px] text-muted underline decoration-line-strong underline-offset-4 hover:text-fg">
            Every task, one by one
          </button>
          {sum.unpriced > 0 && <p className="mt-2 text-[11.5px] text-dim">{times(sum.unpriced)} went to models without a known price. Their tokens are counted, their cost isn't.</p>}
        </>
      )}
    </section>
  );
}

function Figure({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col-reverse justify-end">
      <dt className="mt-0.5 text-[12px] text-faint">{label}</dt>
      <dd className={big ? "text-[26px] font-semibold leading-8 tracking-tight tabular-nums" : "text-[18px] font-medium leading-8 tabular-nums"}>{value}</dd>
    </div>
  );
}

const SHOWN = 4;

/** bars by money; by tokens while nothing has cost anything */
function Ranking<T extends Share>({ title, lead, rows, name, hint }: { title: string; lead?: string; rows: T[]; name: (r: T) => React.ReactNode; hint?: (r: T) => string }) {
  const [all, setAll] = useState(false);
  const paid = rows.some((r) => r.cost > 0);
  const size = (r: T) => (paid ? r.cost : tokensOf(r));
  const max = Math.max(...rows.map(size), 1e-9);
  return (
    <div className="min-w-0">
      <h4 className="text-[12.5px] font-medium">{title}</h4>
      {lead && <p className="mt-0.5 truncate text-[12px] text-faint">{lead}</p>}
      <ul className="mt-2.5 space-y-2.5">
        {rows.slice(0, all ? undefined : SHOWN).map((r) => (
          <li key={r.id} title={`${hint ? `${hint(r)}\n` : ""}${times(r.requests)}, ${formatTokens(r.in)} tokens in, ${formatTokens(r.out)} out`}>
            <div className="mb-1 flex items-center justify-between gap-3 text-[12.5px]">
              <span className="flex min-w-0 items-center gap-1.5 truncate text-muted">{name(r)}</span>
              <span className="flex-none tabular-nums">
                {r.cost > 0 ? (r.cost >= 0.01 ? money(r.cost) : formatUsd(r.cost)) : r.unpriced ? "No price" : "Free"}
                <span className="ml-2 text-dim">{formatTokens(tokensOf(r))}</span>
              </span>
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-tint/5">
              <div className="lifetime-bar h-full rounded-full" style={{ width: `${Math.max(size(r) > 0 ? 1.5 : 0, (size(r) / max) * 100)}%` }} />
            </div>
          </li>
        ))}
      </ul>
      {rows.length > SHOWN && (
        <button onClick={() => setAll((a) => !a)} className="mt-2 text-[12px] text-faint hover:text-muted">
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}
