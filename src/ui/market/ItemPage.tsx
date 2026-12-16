import { useEffect, useState } from "react";
import type { MarketItem } from "@/core/market/pack";
import type { Files } from "@/core/workspace/vfs";
import { useAccount } from "@/state/account";
import { coverOf, importSkill, importTheme, ownedTheme, projectFiles, remix, skillOf, useMarket } from "@/state/market";
import { useStore } from "@/state/store";
import { IconChevron, IconPlay, IconStop } from "../icons";
import { Button, ConfirmDialog, IconButton } from "../primitives";
import { ThemePreview } from "../settings/ThemeStudio";
import { LivePreview } from "./LivePreview";
import { dateText, Picture } from "./MarketPage";

const size = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

/** one project, theme or skill */
export function ItemPage({ item }: { item: MarketItem }) {
  const { show, publish, drop } = useMarket();
  const mine = useAccount((s) => s.user?.uid === item.authorUid);
  const have = useStore((s) => ownedTheme(s.settings.customThemes, item));
  const on = useStore((s) => s.settings.theme === item.theme?.id || (!!have && s.settings.theme === have.id));
  const toast = useStore((s) => s.toast);
  const [cover, setCover] = useState("");
  const [files, setFiles] = useState<Files | null>(null);
  const [skill, setSkill] = useState<string | null>(null);
  const [imported, setImported] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    let live = true;
    coverOf(item).then((c) => live && setCover(c), () => undefined);
    if (item.type === "skill") skillOf(item).then((t) => live && setSkill(t), (e: Error) => live && setSkill(e.message));
    return () => {
      live = false;
    };
  }, [item]);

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

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="main-header flex h-12 flex-none items-center gap-1.5 border-b border-line px-3">
        <IconButton onClick={() => show(null)} aria-label="Back to the Marketplace" title="Back to the Marketplace">
          <IconChevron size={15} className="rotate-180" />
        </IconButton>
        <h1 className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{item.title}</h1>
        {mine && (
          <>
            <Button size="sm" onClick={() => publish({ type: item.type, item })}>
              Publish an update
            </Button>
            <Button size="sm" variant="ghost" className="hover:text-bad" onClick={() => setAsking(true)}>
              Remove
            </Button>
          </>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid w-full max-w-[1180px] gap-x-9 gap-y-6 px-6 pb-16 pt-6 lg:grid-cols-[minmax(0,1fr)_290px]">
          <div className="min-w-0">
            {item.theme && <ThemePreview draft={item.theme} />}
            {(item.type === "project" || item.thumb) && (
              <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border border-line">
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
            {item.type === "skill" && (
              <section className={item.thumb ? "mt-7" : ""}>
                <h2 className="text-[14px] font-medium">What it tells Spark to do</h2>
                <pre className="mt-2.5 max-h-[60vh] select-text overflow-auto whitespace-pre-wrap break-words rounded-xl border border-line bg-bg p-4 font-mono text-[12px] leading-relaxed text-muted">{skill ?? "Loading"}</pre>
              </section>
            )}
          </div>
          <aside className="min-w-0">
            <h2 className="text-balance text-[20px] font-semibold leading-tight tracking-tight">{item.title}</h2>
            <p className="mt-1 text-[13px] text-faint">by {item.authorName}</p>
            {item.type === "project" ? (
              <Button variant="primary" className="mt-5 w-full" disabled={busy} onClick={() => void go(() => remix(item))}>
                Open and remix
              </Button>
            ) : item.type === "theme" ? (
              have && !on ? (
                <div className="mt-5">
                  <div className="rounded-lg border border-line-strong bg-raised px-3 py-2.5 text-[13px]">
                    <span className="font-medium">Already in your themes</span>
                    <span className="text-faint">, as “{have.name}”.</span>
                  </div>
                  <Button className="mt-2 w-full" onClick={() => importTheme(item)}>
                    Turn it on
                  </Button>
                </div>
              ) : (
                <Button variant="primary" className="mt-5 w-full" disabled={on} onClick={() => importTheme(item)}>
                  {on ? (have && have.id !== item.theme?.id ? "Already in your themes · on" : "Applied") : "Apply theme"}
                </Button>
              )
            ) : imported ? (
              <p className="mt-5 rounded-lg bg-raised px-3 py-2.5 text-[13px]">
                Imported. Type <span className="font-mono">/{imported}</span> to use it.
              </p>
            ) : (
              <Button variant="primary" className="mt-5 w-full" disabled={busy || skill === null} onClick={() => void go(async () => setImported(await importSkill(item)))}>
                Import skill
              </Button>
            )}
            <p className="mt-2 text-[12px] leading-relaxed text-faint">{item.type === "project" ? "You get your own copy in a new conversation." : item.type === "theme" ? "It's added to your themes and turned on." : "It's added to your skills. Read it first: Spark follows what it says."}</p>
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
