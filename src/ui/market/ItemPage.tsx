import { useEffect, useState } from "react";
import { isAdmin } from "@/core/market/admin";
import type { AddonValue, MarketItem } from "@/core/market/pack";
import type { Mod } from "@/core/mods/mod";
import { modSummary } from "@/core/mods/mod";
import type { Files } from "@/core/workspace/vfs";
import { useAccount } from "@/state/account";
import type { Comment } from "@/state/marketCloud";
import { addonContents, counted, coverOf, importSkill, importTheme, installAddon, installMod, modOf, ownedTheme, projectFiles, remix, skillOf, useMarket } from "@/state/market";
import { useStore } from "@/state/store";
import { IconChevron, IconHeart, IconPlay, IconShield, IconStop, IconTrash } from "../icons";
import { Button, ConfirmDialog, cx, IconButton, inputCls } from "../primitives";
import { ThemePreview } from "../settings/ThemeStudio";
import { Stage } from "../mods/ModStudio";
import { LivePreview } from "./LivePreview";
import { dateText, InstalledBar, Picture } from "./MarketPage";
import { ActionBar, byline, Marks, Stats, useInstalled } from "./parts";

const size = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
const cloud = () => import("@/state/marketCloud");

/** one project, mod, theme, addon or skill */
export function ItemPage({ item }: { item: MarketItem }) {
  const { show, publish, drop, patch } = useMarket();
  const user = useAccount((s) => s.user);
  const mine = user?.uid === item.authorUid;
  const admin = isAdmin(user);
  const have = useStore((s) => ownedTheme(s.settings.customThemes, item));
  const on = useStore((s) => s.settings.theme === item.theme?.id || (!!have && s.settings.theme === have.id));
  const toast = useStore((s) => s.toast);
  const got = useInstalled(item);
  const [cover, setCover] = useState("");
  const [files, setFiles] = useState<Files | null>(null);
  const [skill, setSkill] = useState<string | null>(null);
  const [mod, setMod] = useState<Mod | string | null>(null);
  const [addon, setAddon] = useState<AddonValue | string | null>(null);
  const [imported, setImported] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [liked, setLiked] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    coverOf(item).then((c) => live && setCover(c), () => undefined);
    if (item.type === "skill") skillOf(item).then((t) => live && setSkill(t), (e: Error) => live && setSkill(e.message));
    if (item.type === "mod") modOf(item).then((m) => live && setMod(m), (e: Error) => live && setMod(e.message));
    if (item.type === "addon") addonContents(item).then((a) => live && setAddon(a), (e: Error) => live && setAddon(e.message));
    return () => {
      live = false;
    };
    // the content only changes with a new version
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, item.updatedAt]);

  // live counters and verification; one view per person
  useEffect(() => {
    let off = () => {};
    let live = true;
    void cloud().then((c) => {
      if (!live) return;
      off = c.watch(item.id, (fresh) => fresh && patch(fresh));
      c.liked(item).then((v) => live && setLiked(v), () => undefined);
    });
    counted(item, "views");
    return () => {
      live = false;
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, user?.uid]);

  const go = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast((e as Error).message, "error");
    }
    setBusy(false);
  };
  const running = !!files;
  const like = () =>
    void go(async () => {
      if (!user) throw new Error("Sign in to like things.");
      const next = !liked;
      setLiked(next);
      try {
        await (await cloud()).like(item, next);
      } catch (e) {
        setLiked(!next);
        throw e;
      }
    });

  const primary =
    item.type === "project" ? (
      <Button variant="primary" className="w-full" disabled={busy} onClick={() => void go(() => remix(item))}>
        Open and remix
      </Button>
    ) : item.type === "theme" ? (
      have && !on ? (
        <Button className="w-full" onClick={() => importTheme(item)}>
          Already in your themes: turn it on
        </Button>
      ) : (
        <Button variant="primary" className="w-full" disabled={on} onClick={() => importTheme(item)}>
          {on ? (have && have.id !== item.theme?.id ? "Already in your themes · on" : "Applied") : "Apply theme"}
        </Button>
      )
    ) : item.type === "mod" ? (
      <Button variant="primary" className="w-full" disabled={busy || typeof mod !== "object" || !!got} onClick={() => void go(() => installMod(item))}>
        {got ? "Installed" : "Install mod"}
      </Button>
    ) : item.type === "addon" ? (
      <Button variant="primary" className="w-full" disabled={busy || typeof addon !== "object" || !!got} onClick={() => void go(async () => toast(`Installed and on: ${await installAddon(item)}.`, "success"))}>
        {got ? "Installed" : "Install addon"}
      </Button>
    ) : imported ? (
      <p className="rounded-lg bg-raised px-3 py-2.5 text-[13px]">
        Imported. Type <span className="font-mono">/{imported}</span> to use it.
      </p>
    ) : (
      <Button variant="primary" className="w-full" disabled={busy || skill === null || !!got} onClick={() => void go(async () => setImported(await importSkill(item)))}>
        {got ? "Imported" : "Import skill"}
      </Button>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="main-header flex h-12 flex-none items-center gap-1.5 border-b border-line px-3">
        <IconButton onClick={() => show(null)} aria-label="Back to the Marketplace" title="Back to the Marketplace">
          <IconChevron size={15} className="rotate-180" />
        </IconButton>
        <h1 className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{item.title}</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid w-full max-w-[1180px] gap-x-9 gap-y-6 px-6 pb-16 pt-6 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0">
            {item.theme && <ThemePreview draft={item.theme} />}
            {item.type === "mod" && (typeof mod === "object" && mod ? <Stage mod={mod} /> : <p className="rounded-xl border border-line p-6 text-[13px] text-muted">{mod ?? "Loading the mod"}</p>)}
            {(item.type === "project" || (item.thumb && item.type !== "mod")) && (
              <div className={cx("relative aspect-[16/10] w-full overflow-hidden rounded-xl border border-line", item.type === "addon" && "mb-6")}>
                {files ? <LivePreview id={item.id} files={files} /> : <Picture item={item} src={cover} className="absolute inset-0" />}
              </div>
            )}
            {item.type === "project" && (
              <div className="mt-2.5 flex items-center gap-3 text-[12.5px] text-faint">
                <Button size="sm" disabled={busy} onClick={() => (running ? setFiles(null) : void go(async () => setFiles(await projectFiles(item))))}>
                  {running ? <IconStop size={12} /> : <IconPlay size={10} />} {running ? "Stop" : "Try it here"}
                </Button>
                {running && "It runs in a sandbox and can't reach your files or keys."}
              </div>
            )}
            {item.type === "mod" && typeof mod === "object" && mod && (
              <p className="mt-2.5 text-[12.5px] text-faint">It changes: {modSummary(mod.manifest).join(", ")}. Mods run sealed off: no internet, no files, no keys, no accounts.</p>
            )}
            {item.type === "addon" && <AddonContents addon={addon} />}
            {item.type === "skill" && (
              <section className={item.thumb ? "mt-7" : ""}>
                <h2 className="text-[14px] font-medium">What it tells Spark to do</h2>
                <pre className="mt-2.5 max-h-[60vh] select-text overflow-auto whitespace-pre-wrap break-words rounded-xl border border-line bg-bg p-4 font-mono text-[12px] leading-relaxed text-muted">{skill ?? "Loading"}</pre>
              </section>
            )}
            <Comments item={item} />
          </div>
          <aside className="min-w-0">
            <Marks item={item} className="mb-2" />
            <h2 className="text-balance text-[20px] font-semibold leading-tight tracking-tight">{item.title}</h2>
            <p className="mt-1 text-[13px] text-faint">by {byline(item)}</p>
            <Stats item={item} className="mt-2" />

            <div className="mt-5 flex gap-2">
              <div className="min-w-0 flex-1">{primary}</div>
              <Button aria-pressed={!!liked} title={liked ? "Unlike" : "Like"} disabled={busy || liked === null && !!user} onClick={like} className={cx(liked && "text-bad")}>
                <IconHeart size={14} fill={liked ? "currentColor" : "none"} /> {item.likes}
              </Button>
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-faint">
              {item.type === "project"
                ? "You get your own copy in a new conversation."
                : item.type === "theme"
                  ? "It's added to your themes and turned on."
                  : item.type === "mod"
                    ? "It's turned on at once. Turn it off any time in Settings, Mods."
                    : item.type === "addon"
                      ? "Everything in it is installed and turned on in one step. What you have already isn't added twice."
                      : "It's added to your skills. Read it first: Spark follows what it says."}
            </p>

            {got && item.type !== "project" && <InstalledBar item={item} />}

            {mine && (
              <ActionBar className="mt-4">
                <span className="w-full px-1 text-[11.5px] font-medium text-faint">Your listing</span>
                <Button size="sm" variant="primary" className="flex-1" onClick={() => publish({ type: item.type, item })}>
                  Publish an update
                </Button>
                <Button size="sm" variant="ghost" className="flex-1 hover:text-bad" onClick={() => setAsking(true)}>
                  Remove from Marketplace
                </Button>
              </ActionBar>
            )}

            {admin && !item.official && (
              <ActionBar className="mt-4">
                <span className="w-full px-1 text-[11.5px] font-medium text-faint">Spark Studio moderation</span>
                <Button
                  size="sm"
                  variant={item.verified ? "ghost" : "primary"}
                  className="flex-1"
                  disabled={busy}
                  onClick={() =>
                    void go(async () => {
                      await (await cloud()).setVerified(item, !item.verified);
                      patch({ ...item, verified: !item.verified });
                      toast(item.verified ? "No longer verified." : "Verified. It's ranked higher now.", "success");
                    })
                  }
                >
                  <IconShield size={13} /> {item.verified ? "Unverify" : "Verify"}
                </Button>
              </ActionBar>
            )}

            {item.description && <p className="mt-6 select-text whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-muted">{item.description}</p>}
            <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 border-t border-line pt-4 text-[12.5px] text-faint [&>dd]:text-right [&>dd]:text-muted">
              <dt>Version</dt>
              <dd>{item.version}</dd>
              <dt>Updated</dt>
              <dd>{dateText(item.updatedAt)}</dd>
              {item.type === "project" && (
                <>
                  <dt>Files</dt>
                  <dd>
                    {item.files}, {size(item.bytes)}
                  </dd>
                </>
              )}
              {item.includes.length > 0 && (
                <>
                  <dt>Contains</dt>
                  <dd>{item.includes.join(", ")}</dd>
                </>
              )}
              {item.tags.length > 0 && (
                <>
                  <dt>Tags</dt>
                  <dd>{item.tags.join(", ")}</dd>
                </>
              )}
            </dl>
          </aside>
        </div>
      </div>
      <ConfirmDialog
        open={asking}
        title={`Remove “${item.title}” from the Marketplace?`}
        body="Nobody will find it any more. Copies people already made stay with them, and so does your own."
        confirmLabel="Remove"
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          void go(() => drop(item));
        }}
      />
    </div>
  );
}

function AddonContents({ addon }: { addon: AddonValue | string | null }) {
  if (!addon || typeof addon === "string") return <p className="rounded-xl border border-line p-6 text-[13px] text-muted">{addon ?? "Loading what's in it"}</p>;
  const rows: [string, string[]][] = [
    ["Mods", addon.mods.map((f) => { try { return (JSON.parse(f["manifest.json"] ?? "{}") as { name?: string }).name ?? "Mod"; } catch { return "Mod"; } })],
    ["Themes", addon.themes.map((t) => t.name)],
    ["Skills", addon.skills.map((t) => /^name:\s*(.+)$/m.exec(t)?.[1]?.trim() ?? "Skill")],
    ["Projects", addon.projects.map((p) => p.title)],
  ];
  return (
    <section>
      <h2 className="text-[14px] font-medium">What's in this addon</h2>
      <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
        {rows
          .filter(([, list]) => list.length)
          .map(([label, list]) => (
            <div key={label} className="rounded-xl border border-line px-4 py-3">
              <div className="text-[12px] font-medium text-faint">{label}</div>
              <ul className="mt-1 grid gap-0.5 text-[13px] text-muted">
                {list.map((n, i) => (
                  <li key={i} className="truncate">
                    {n}
                  </li>
                ))}
              </ul>
            </div>
          ))}
      </div>
    </section>
  );
}

const NAME = "spark.market.name";

function Comments({ item }: { item: MarketItem }) {
  const user = useAccount((s) => s.user);
  const admin = isAdmin(user);
  const toast = useStore((s) => s.toast);
  const setModal = useStore((s) => s.setModal);
  const [list, setList] = useState<Comment[] | null>(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [name, setName] = useState(() => localStorage.getItem(NAME) ?? (user?.name && !user.name.includes("@") ? user.name : ""));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let off = () => {};
    let live = true;
    void cloud().then((c) => {
      if (live) off = c.watchComments(item.id, (l, e) => (l ? setList(l) : setError(e ?? "")));
    });
    return () => {
      live = false;
      off();
    };
  }, [item.id]);

  const send = async () => {
    if (!text.trim() || busy) return;
    if (!admin && name.trim().length < 2) return toast("Fill in the name people will see.", "error");
    setBusy(true);
    try {
      if (!admin) localStorage.setItem(NAME, name.trim());
      await (await cloud()).addComment(item.id, text, name);
      setText("");
    } catch (e) {
      toast((e as Error).message, "error");
    }
    setBusy(false);
  };

  return (
    <section className="mt-10 border-t border-line pt-6">
      <h2 className="text-[14px] font-medium">
        Comments <span className="text-faint">{list ? list.length : ""}</span>
      </h2>
      {user ? (
        <form
          className="mt-3 grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea className={cx(inputCls, "h-auto resize-y py-2 leading-relaxed")} rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="What did you think? Feedback helps the person who made it." aria-label="Your comment" />
          <div className="flex items-center gap-2">
            {admin ? <span className="flex-1 text-[12px] text-faint">Posted as Spark Studio</span> : <input className={cx(inputCls, "h-8 max-w-[220px] flex-1 text-[12.5px]")} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Your name" aria-label="Your name" />}
            <div className="flex-1" />
            <Button size="sm" type="submit" variant="primary" disabled={busy || !text.trim()}>
              {busy ? "Posting" : "Post"}
            </Button>
          </div>
        </form>
      ) : (
        <p className="mt-2 text-[12.5px] text-faint">
          <button className="underline underline-offset-2 hover:text-fg" onClick={() => setModal("settings", "account")}>
            Sign in
          </button>{" "}
          to comment.
        </p>
      )}
      {error && <p className="mt-3 text-[12.5px] text-bad-fg">{error}</p>}
      <ul className="mt-4 grid gap-3">
        {(list ?? []).map((c) => (
          <li key={c.id} className="group/c rounded-xl border border-line px-4 py-3">
            <div className="flex items-center gap-2 text-[12px]">
              <span className="font-medium text-fg">{c.name}</span>
              {c.official && <span className="rounded-full bg-spark/15 px-1.5 text-[10px] font-semibold text-spark">Spark Studio</span>}
              {c.uid === item.authorUid && !c.official && <span className="rounded-full bg-tint/8 px-1.5 text-[10px] text-faint">Author</span>}
              <span className="text-faint">{dateText(c.createdAt)}</span>
              <div className="flex-1" />
              {(c.uid === user?.uid || admin) && (
                <IconButton
                  aria-label="Delete comment"
                  title="Delete"
                  className="opacity-0 transition-opacity group-hover/c:opacity-100 focus-visible:opacity-100"
                  onClick={() =>
                    void cloud()
                      .then((cl) => cl.deleteComment(item.id, c.id))
                      .catch((e: Error) => toast(e.message, "error"))
                  }
                >
                  <IconTrash size={13} />
                </IconButton>
              )}
            </div>
            <p className="mt-1 select-text whitespace-pre-wrap break-words text-[13px] leading-relaxed text-muted">{c.text}</p>
          </li>
        ))}
        {list && !list.length && <li className="text-[12.5px] text-faint">No comments yet.</li>}
      </ul>
    </section>
  );
}
