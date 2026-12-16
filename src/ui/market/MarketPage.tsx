import { useEffect, useMemo, useState, type ReactNode } from "react";
import { TAGS, type MarketItem, type MarketType } from "@/core/market/pack";
import { useAccount } from "@/state/account";
import { importSkill, importTheme, ownedTheme, useMarket } from "@/state/market";
import { useStore } from "@/state/store";
import { IconCode, IconCube, IconGlobe, IconSearch, IconUpload } from "../icons";
import { Select } from "../pickers";
import { Button, cx, inputCls, Segmented } from "../primitives";
import { ThemePreview } from "../settings/ThemeStudio";
import { ItemPage } from "./ItemPage";

const ANY = "*";
const KIND_ICON = { website: IconGlobe, app: IconCode, "3d": IconCube } as const;

export const dateText = (t: number) => new Date(t).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });

export function MarketPage() {
  const { items, more, loading, error, load, open, show, publish } = useMarket();
  const user = useAccount((s) => s.user);
  const sid = useStore((s) => s.activeId);
  const [text, setText] = useState("");
  const [type, setType] = useState<"all" | MarketType | "mine">("all");
  const [tag, setTag] = useState(ANY);

  useEffect(() => void load(), [load]);

  const found = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return (items ?? []).filter((x) => {
      if (type === "mine" ? x.authorUid !== user?.uid : type !== "all" && x.type !== type) return false;
      if (tag !== ANY && !x.tags.includes(tag)) return false;
      const all = `${x.title} ${x.description} ${x.tags.join(" ")} ${x.authorName}`.toLowerCase();
      return words.every((w) => all.includes(w));
    });
  }, [items, text, type, tag, user]);
  const projects = found.filter((x) => x.type === "project");
  const themes = found.filter((x) => x.type === "theme");
  const skills = found.filter((x) => x.type === "skill");
  const tags = useMemo(() => [...new Set([...TAGS, ...(items ?? []).flatMap((x) => x.tags)])], [items]);

  const item = open ? items?.find((x) => x.id === open) : null;
  if (item) return <ItemPage key={item.id} item={item} />;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="main-header flex h-12 flex-none items-center gap-3 border-b border-line px-5">
        <h1 className="text-[13.5px] font-medium">Marketplace</h1>
        <div className="flex-1" />
        <Button size="sm" variant="primary" onClick={() => publish({ type: "project", sid })}>
          <IconUpload size={13} /> Publish
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1120px] px-6 pb-16 pt-6">
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="relative min-w-[200px] flex-1">
              <IconSearch size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search projects, themes and skills" aria-label="Search the Marketplace" className={cx(inputCls, "pl-9")} />
            </label>
            <Segmented
              value={type}
              onChange={setType}
              options={[
                { value: "all", label: "All" },
                { value: "project", label: "Projects" },
                { value: "theme", label: "Themes" },
                { value: "skill", label: "Skills" },
                ...(user ? [{ value: "mine" as const, label: "Yours" }] : []),
              ]}
            />
            <div className="w-[150px]">
              <Select ariaLabel="Tag" value={tag} onChange={setTag} options={[{ value: ANY, label: "Any tag" }, ...tags.map((t) => ({ value: t, label: t }))]} />
            </div>
          </div>

          {error ? (
            <Notice text={error}>
              <Button onClick={() => void load()}>Try again</Button>
            </Notice>
          ) : !items ? (
            <Notice text="Looking for what's new" />
          ) : !items.length ? (
            <Notice text="Nothing has been published yet. Yours can be the first: everyone who opens Spark Studio will find it here.">
              <Button variant="primary" onClick={() => publish({ type: "project", sid })}>
                Publish something
              </Button>
            </Notice>
          ) : !found.length ? (
            <Notice text={type === "mine" && !text && tag === ANY ? "You haven't published anything yet." : "Nothing matches that."} />
          ) : null}

          {projects.length > 0 && (
            <section className="mt-8">
              <h2 className="text-[15px] font-semibold">Projects</h2>
              <div className="mt-3.5 grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-x-5 gap-y-7">
                {projects.map((x) => (
                  <ProjectTile key={x.id} item={x} onOpen={() => show(x.id)} />
                ))}
              </div>
            </section>
          )}
          {themes.length > 0 && (
            <section className="mt-10">
              <h2 className="text-[15px] font-semibold">Themes</h2>
              <div className="mt-3.5 grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-x-5 gap-y-7">
                {themes.map((x) => (
                  <ThemeTile key={x.id} item={x} onOpen={() => show(x.id)} />
                ))}
              </div>
            </section>
          )}
          {skills.length > 0 && (
            <section className="mt-10">
              <h2 className="text-[15px] font-semibold">Skills</h2>
              <ul className="mt-2 divide-y divide-line border-y border-line">
                {skills.map((x) => (
                  <SkillRow key={x.id} item={x} onOpen={() => show(x.id)} />
                ))}
              </ul>
            </section>
          )}
          {items && more && !error && (
            <div className="mt-8 text-center">
              <Button onClick={() => void load(true)} disabled={loading}>
                {loading ? "Loading" : "Show more"}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Notice({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="mx-auto max-w-[420px] pt-24 text-center">
      <p className="text-[13.5px] leading-relaxed text-muted">{text}</p>
      {children && <div className="mt-5">{children}</div>}
    </div>
  );
}

export function Picture({ item, src, className }: { item: MarketItem; src?: string; className?: string }) {
  const Icon = KIND_ICON[item.kind ?? "website"];
  const url = src || item.thumb;
  return (
    <span className={cx("block overflow-hidden bg-raised", className)}>
      {url ? (
        <img src={url} alt="" className="size-full object-cover object-top" draggable={false} />
      ) : (
        <span className="grid size-full place-items-center text-dim">
          <Icon size={26} />
        </span>
      )}
    </span>
  );
}

function ProjectTile({ item, onOpen }: { item: MarketItem; onOpen: () => void }) {
  return (
    <button onClick={onOpen} className="group/tile min-w-0 text-left">
      <Picture item={item} className="aspect-[16/10] rounded-xl border border-line transition-[border-color,transform] duration-300 group-hover/tile:border-line-strong group-active/tile:scale-[0.99]" />
      <span className="mt-2.5 block truncate text-[13.5px] font-medium text-fg">{item.title}</span>
      <span className="mt-0.5 block truncate text-[12.5px] text-faint">by {item.authorName}</span>
    </button>
  );
}

function ThemeTile({ item, onOpen }: { item: MarketItem; onOpen: () => void }) {
  const have = useStore((s) => ownedTheme(s.settings.customThemes, item));
  const on = useStore((s) => s.settings.theme === item.theme!.id || (!!have && s.settings.theme === have.id));
  return (
    <div className="min-w-0">
      <button onClick={onOpen} aria-label={`Open ${item.title}`} className="block w-full text-left transition-transform duration-300 active:scale-[0.99]">
        <ThemePreview draft={item.theme!} small />
      </button>
      <div className="mt-2.5 flex items-center gap-3">
        <button onClick={onOpen} className="min-w-0 flex-1 text-left">
          <span className="block truncate text-[13.5px] font-medium text-fg">{item.title}</span>
          <span className="mt-0.5 block truncate text-[12.5px] text-faint">by {item.authorName}</span>
        </button>
        {have && !on ? (
          <button onClick={() => importTheme(item)} title={`It's in your themes as “${have.name}”. Click to turn it on.`} className="flex-none rounded-full border border-line-strong bg-raised px-2.5 py-1 text-[11.5px] font-medium text-muted hover:text-fg">
            Already in your themes
          </button>
        ) : (
          <Button size="sm" disabled={on} onClick={() => importTheme(item)}>
            {on ? "Applied" : "Apply theme"}
          </Button>
        )}
      </div>
    </div>
  );
}

function SkillRow({ item, onOpen }: { item: MarketItem; onOpen: () => void }) {
  const toast = useStore((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const take = async () => {
    setBusy(true);
    try {
      toast(`Imported. Type /${await importSkill(item)} to use it.`, "success");
    } catch (e) {
      toast((e as Error).message, "error");
    }
    setBusy(false);
  };
  return (
    <li className="flex items-center gap-4 py-3.5">
      {item.thumb && <Picture item={item} className="h-[50px] w-20 flex-none rounded-lg border border-line" />}
      <button onClick={onOpen} className="min-w-0 flex-1 text-left">
        <span className="block truncate text-[13.5px] font-medium text-fg">{item.title}</span>
        <span className="mt-0.5 line-clamp-1 text-[12.5px] text-muted">{item.description}</span>
        <span className="mt-0.5 block text-[12px] text-faint">by {item.authorName}</span>
      </button>
      <Button size="sm" onClick={() => void take()} disabled={busy}>
        Import skill
      </Button>
    </li>
  );
}
