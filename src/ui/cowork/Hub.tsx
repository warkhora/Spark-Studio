/* The Spark Cowork Hub: every document, presentation, spreadsheet, animation, mailbox and
   whiteboard, with folders, search, tags, stars, recent files and templates. */

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { blockText } from "@/core/cowork/markdown";
import { display } from "@/core/cowork/sheets";
import { templatesOf, type Template } from "@/core/cowork/templates";
import { itemLabel } from "@/core/cowork/canvas";
import { KIND_NAME, KINDS, type BookData, type CanvasData, type CoworkFile, type CoworkKind, type DeckData, type DocData, type MailData, type MotionData } from "@/core/cowork/types";
import { createFile, deleteForever, duplicateFile, folderPath, openFile, patchMeta, trashFile, useCowork } from "@/state/cowork";
import { useStore } from "@/state/store";
import { IconChevron, IconDownload, IconFolder, IconSearch, IconStar, IconUpload } from "../icons";
import { ConfirmDialog, cx, PopoverPanel, Segmented, useDismiss } from "../primitives";
import { KindIcon, KIND_COLOR, KIND_SHORT, timeAgo } from "./kind";
import { CanvasThumb } from "./canvas/Thumb";
import { MotionPlayer } from "./motion/Player";
import { posterTime } from "@/core/cowork/motion";
import { SlideView } from "./slides/SlideView";

const searchText = new WeakMap<CoworkFile, string>();
function textOfFile(f: CoworkFile): string {
  let t = searchText.get(f);
  if (t !== undefined) return t;
  if (f.kind === "doc") t = (f.data as DocData).blocks.map(blockText).join("\n");
  else if (f.kind === "slides") t = (f.data as DeckData).slides.flatMap((s) => s.elements.map((e) => e.html ?? "")).join(" ").replace(/<[^>]+>/g, " ");
  else if (f.kind === "motion") t = (f.data as MotionData).layers.map((l) => `${l.name} ${l.text ?? ""} ${(l.labels ?? []).join(" ")}`).join(" ");
  else if (f.kind === "mail") t = (f.data as MailData).threads.flatMap((th) => [th.subject, ...th.messages.flatMap((m) => [m.from.name ?? "", m.from.email, m.html.replace(/<[^>]+>/g, " ")])]).join(" ").slice(0, 200_000);
  else if (f.kind === "canvas") t = (f.data as CanvasData).items.map(itemLabel).join(" ");
  else t = (f.data as BookData).sheets.flatMap((s) => Object.values(s.cells).map((c) => c.v)).join(" ");
  t = `${f.title}\n${f.tags.join(" ")}\n${t}`.toLowerCase();
  searchText.set(f, t);
  return t;
}

export function Hub() {
  const files = useCowork((s) => s.files);
  const hub = useCowork((s) => s.hub);
  const folders = useCowork((s) => s.folders);
  const setHub = (p: Partial<typeof hub>) => useCowork.setState((s) => ({ hub: { ...s.hub, ...p } }));
  const importer = useRef<HTMLInputElement>(null);
  const toast = useStore((s) => s.toast);

  const all = useMemo(() => Object.values(files), [files]);
  const tags = useMemo(() => [...new Set(all.filter((f) => !f.trashed).flatMap((f) => f.tags))].sort(), [all]);
  const q = hub.query.trim().toLowerCase();
  const shown = useMemo(() => {
    let list = all.filter((f) => (hub.place === "trash" ? f.trashed : !f.trashed));
    if (hub.place === "starred") list = list.filter((f) => f.starred);
    if (hub.place === "folder") list = list.filter((f) => f.folder === hub.folder);
    if (hub.kind !== "all") list = list.filter((f) => f.kind === hub.kind);
    if (hub.tag) list = list.filter((f) => f.tags.includes(hub.tag!));
    if (q) list = list.filter((f) => q.split(/\s+/).every((w) => textOfFile(f).includes(w)));
    const key = (f: CoworkFile) => (hub.place === "recent" ? (f.openedAt ?? f.updatedAt) : f.updatedAt);
    list.sort((a, b) => key(b) - key(a));
    return hub.place === "recent" ? list.slice(0, 24) : list;
  }, [all, hub.place, hub.folder, hub.kind, hub.tag, q]);
  const subfolders = hub.place === "folder" || hub.place === "home" ? folders.filter((f) => f.parent === (hub.place === "folder" ? hub.folder : null)) : [];
  const title = hub.place === "folder" ? (folders.find((f) => f.id === hub.folder)?.name ?? "Folder") : { home: "All files", recent: "Recent", starred: "Starred", trash: "Trash", shared: "Shared", folder: "" }[hub.place];

  const onImport = async (list: FileList | null) => {
    if (!list?.length) return;
    const io = await import("./io");
    for (const file of Array.from(list)) {
      try {
        const f = await io.importFile(file, hub.place === "folder" ? hub.folder : null);
        toast(`Imported ${f.title}.`, "success");
      } catch (e) {
        toast(`Couldn't import ${file.name}: ${(e as Error).message}`, "error");
      }
    }
  };

  return (
    <div
      className="h-full overflow-y-auto"
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void onImport(e.dataTransfer.files);
      }}
    >
      <div className="mx-auto w-full max-w-[1120px] px-6 pb-16 pt-7">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            {hub.place === "folder" ? (
              <div className="flex items-center gap-1 text-[12px] text-faint">
                <button className="hover:text-fg" onClick={() => setHub({ place: "home", folder: null })}>
                  All files
                </button>
                {folderPath(hub.folder).map((f) => (
                  <span key={f.id} className="flex items-center gap-1">
                    <IconChevron size={11} />
                    <button className="hover:text-fg" onClick={() => setHub({ place: "folder", folder: f.id })}>
                      {f.name}
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <div className="text-[12px] text-faint">Spark Cowork</div>
            )}
            <h1 className="mt-0.5 truncate text-[24px] font-semibold tracking-tight">{title}</h1>
          </div>
          <label className="flex h-9 w-[280px] max-w-full items-center gap-2 rounded-lg border border-line-strong bg-bg px-3 focus-within:border-tint/25">
            <IconSearch size={14} className="text-faint" />
            <input value={hub.query} onChange={(e) => setHub({ query: e.target.value })} placeholder="Search titles, tags and text" className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-dim" aria-label="Search files" />
          </label>
          <button onClick={() => importer.current?.click()} className="flex h-9 items-center gap-1.5 rounded-lg border border-line-strong px-3 text-[13px] text-muted hover:bg-hover hover:text-fg" title="Import .docx, .md, .txt, .csv or .xlsx (or drop files here)">
            <IconUpload size={14} />
            Import
          </button>
          <input ref={importer} type="file" multiple accept=".md,.markdown,.txt,.csv,.tsv,.xlsx,.docx" className="hidden" onChange={(e) => (void onImport(e.target.files), (e.target.value = ""))} />
        </div>

        {hub.place === "home" && !q && <Templates />}

        <div className="mt-7 flex flex-wrap items-center gap-2">
          <Segmented
            size="sm"
            value={hub.kind}
            onChange={(v) => setHub({ kind: v })}
            options={[
              { value: "all", label: "All" },
              { value: "doc", label: "Docs" },
              { value: "slides", label: "Slides" },
              { value: "sheet", label: "Sheets" },
              { value: "motion", label: "Motion" },
              { value: "mail", label: "Mail" },
              { value: "canvas", label: "Canvas" },
            ]}
          />
          {tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {tags.map((t) => (
                <button key={t} onClick={() => setHub({ tag: hub.tag === t ? null : t })} className={cx("h-6 rounded-full border px-2.5 text-[11.5px] transition-colors", hub.tag === t ? "border-tint/30 bg-hover text-fg" : "border-line text-faint hover:text-muted")}>
                  #{t}
                </button>
              ))}
            </div>
          )}
          <div className="ml-auto">
            <Segmented
              size="sm"
              value={hub.view}
              onChange={(v) => setHub({ view: v })}
              options={[
                { value: "grid", label: "Grid" },
                { value: "list", label: "List" },
              ]}
            />
          </div>
        </div>

        {subfolders.length > 0 && !q && (
          <div className="mt-4 flex flex-wrap gap-2">
            {subfolders.map((f) => (
              <button key={f.id} onClick={() => setHub({ place: "folder", folder: f.id })} className="flex h-10 items-center gap-2 rounded-lg border border-line bg-surface px-3.5 text-[13px] text-muted hover:bg-hover hover:text-fg">
                <IconFolder size={15} className="text-faint" />
                {f.name}
                <span className="text-[11px] text-dim">{all.filter((x) => x.folder === f.id && !x.trashed).length}</span>
              </button>
            ))}
          </div>
        )}

        {shown.length === 0 ? (
          <Empty place={hub.place} searching={!!q || !!hub.tag || hub.kind !== "all"} />
        ) : hub.view === "grid" ? (
          <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-4">
            {shown.map((f) => (
              <Card key={f.id} f={f} />
            ))}
          </div>
        ) : (
          <div className="mt-4 overflow-hidden rounded-xl border border-line">
            {shown.map((f) => (
              <Row key={f.id} f={f} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Templates() {
  const [kind, setKind] = useState<CoworkKind>("doc");
  return (
    <section className="mt-6" aria-label="Start from a template">
      <div className="flex items-center gap-3">
        <h2 className="text-[14px] font-medium">Start something</h2>
        <div className="flex flex-wrap gap-1">
          {KINDS.map((k) => (
            <button key={k} onClick={() => setKind(k)} className={cx("flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] transition-colors", kind === k ? "bg-hover text-fg" : "text-faint hover:text-muted")}>
              <KindIcon kind={k} size={13} />
              {KIND_SHORT[k]}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
        {templatesOf(kind).map((t) => (
          <TemplateCard key={t.id} t={t} />
        ))}
      </div>
    </section>
  );
}

function TemplateCard({ t }: { t: Template }) {
  const preview = useMemo(() => t.make(), [t]);
  const c = KIND_COLOR[t.kind];
  return (
    <button onClick={() => createFile(t.kind, { template: t.id })} className="cw-card group overflow-hidden rounded-xl border border-line bg-surface text-left transition-colors hover:border-line-strong">
      <div className="relative h-[92px] overflow-hidden border-b border-line" style={{ background: `linear-gradient(160deg, ${c}1f, transparent 70%)` }}>
        <Preview kind={t.kind} data={preview.data} />
      </div>
      <div className="px-3 py-2">
        <div className="truncate text-[12.5px] font-medium">{t.name}</div>
        <div className="truncate text-[11.5px] text-faint">{t.hint}</div>
      </div>
    </button>
  );
}

function Preview({ kind, data }: { kind: CoworkKind; data: CoworkFile["data"] }) {
  if (kind === "motion") {
    const m = data as MotionData;
    return (
      <div className="absolute inset-2 overflow-hidden rounded-md shadow-sm">
        <MotionStill m={m} />
      </div>
    );
  }
  if (kind === "canvas") return <CanvasThumb d={data as CanvasData} />;
  if (kind === "mail") {
    const d = data as MailData;
    const list = d.threads.filter((t) => t.box === "inbox").slice(0, 5);
    return (
      <div className="absolute inset-x-3 top-2.5 space-y-1 text-[8.5px] leading-[1.35] text-muted">
        <div className="text-[10px] font-semibold text-fg">{d.source === "gmail" ? "Gmail" : "Spark Mail"} · {d.threads.filter((t) => t.unread && t.box === "inbox").length} unread</div>
        {list.length ? (
          list.map((t) => (
            <div key={t.id} className={cx("flex gap-1.5 truncate", t.unread && "font-semibold text-fg")}>
              <span className="w-12 flex-none truncate">{t.messages[t.messages.length - 1]?.from.name ?? t.messages[0]?.from.email ?? ""}</span>
              <span className="truncate">{t.subject}</span>
            </div>
          ))
        ) : (
          <div className="text-faint">{d.source === "gmail" ? "Connect to load your threads" : "No mail yet"}</div>
        )}
      </div>
    );
  }
  if (kind === "slides") {
    const d = data as DeckData;
    return d.slides[0] ? (
      <div className="absolute inset-2 overflow-hidden rounded-md shadow-sm">
        <SlideView deck={d} slide={d.slides[0]} width={200} />
      </div>
    ) : null;
  }
  if (kind === "sheet") {
    const b = data as BookData;
    const s = b.sheets[0];
    return (
      <div className="absolute inset-2 grid grid-cols-4 overflow-hidden rounded-md border border-line bg-bg text-[8.5px] leading-[15px] text-muted">
        {Array.from({ length: 24 }, (_, i) => {
          const r = Math.floor(i / 4);
          const col = i % 4;
          return (
            <div key={i} className={cx("truncate border-b border-r border-line px-1", r === 0 && "font-semibold text-fg")}>
              {s ? display(b, s, r, col) : ""}
            </div>
          );
        })}
      </div>
    );
  }
  const d = data as DocData;
  return (
    <div className="absolute inset-x-3 top-2.5 space-y-0.5 text-[8.5px] leading-[1.35] text-muted">
      {d.blocks.slice(0, 7).map((b) => (
        <div key={b.id} className={cx("truncate", b.type.startsWith("h") && "text-[10px] font-semibold text-fg")}>
          {b.type === "todo" ? "☐ " : b.type === "bullet" ? "• " : ""}
          {blockText(b).split("\n")[0]}
        </div>
      ))}
    </div>
  );
}

/** a still frame, measured to its box */
function MotionStill({ m }: { m: MotionData }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="h-full w-full" style={{ background: m.bg }}>
      {size.w > 0 && <MotionPlayer data={m} width={size.w} height={size.h} playing={false} time={posterTime(m)} />}
    </div>
  );
}

const EXPORTS: Record<CoworkKind, string[]> = { doc: ["pdf", "docx", "md"], slides: ["pdf", "png"], sheet: ["xlsx", "csv"], motion: ["webm", "gif"], mail: ["md"], canvas: ["png", "svg", "md"] };

function Card({ f }: { f: CoworkFile }) {
  return (
    <div className="cw-card group relative overflow-hidden rounded-xl border border-line bg-surface transition-colors hover:border-line-strong">
      <button onClick={() => openFile(f.id)} className="block w-full text-left" title={`Open ${f.title}`}>
        <div className="relative h-[124px] overflow-hidden border-b border-line bg-bg/40">
          <Preview kind={f.kind} data={f.data} />
        </div>
        <div className="flex items-center gap-2 px-3 py-2.5">
          <KindIcon kind={f.kind} size={16} className="flex-none" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium">{f.title}</div>
            <div className="truncate text-[11.5px] text-faint">
              {f.trashed ? "In the trash" : `Edited ${timeAgo(f.updatedAt)}`}
              {f.tags.length ? ` · #${f.tags.join(" #")}` : ""}
            </div>
          </div>
        </div>
      </button>
      <div className="absolute right-2 top-2 flex gap-1">
        <button
          onClick={() => patchMeta(f.id, { starred: !f.starred })}
          className={cx("grid size-7 place-items-center rounded-md border border-line bg-panel/90 transition-opacity", f.starred ? "text-spark" : "text-faint opacity-0 hover:text-fg group-hover:opacity-100")}
          aria-label={f.starred ? "Unstar" : "Star"}
          title={f.starred ? "Starred" : "Star"}
        >
          <IconStar size={13} fill={f.starred ? "currentColor" : "none"} />
        </button>
        <FileMenu f={f} />
      </div>
    </div>
  );
}

function Row({ f }: { f: CoworkFile }) {
  const folder = useCowork((s) => s.folders.find((x) => x.id === f.folder)?.name);
  return (
    <div className="group flex h-11 items-center gap-3 border-b border-line px-3 last:border-b-0 hover:bg-hover/50">
      <KindIcon kind={f.kind} size={16} className="flex-none" />
      <button onClick={() => openFile(f.id)} className="min-w-0 flex-1 truncate text-left text-[13px]">
        {f.title}
      </button>
      <span className="hidden w-28 truncate text-[12px] text-faint md:block">{KIND_NAME[f.kind]}</span>
      <span className="hidden w-32 truncate text-[12px] text-faint lg:block">{folder ?? "—"}</span>
      <span className="w-28 truncate text-right text-[12px] text-faint">{timeAgo(f.updatedAt)}</span>
      <button onClick={() => patchMeta(f.id, { starred: !f.starred })} className={cx("grid size-7 place-items-center rounded-md", f.starred ? "text-spark" : "text-dim hover:text-fg")} aria-label={f.starred ? "Unstar" : "Star"}>
        <IconStar size={13} fill={f.starred ? "currentColor" : "none"} />
      </button>
      <FileMenu f={f} />
    </div>
  );
}

function Empty({ place, searching }: { place: string; searching: boolean }) {
  return (
    <div className="mt-10 rounded-xl border border-dashed border-line-strong px-6 py-12 text-center">
      <div className="text-[14px] font-medium">{searching ? "Nothing matches" : place === "trash" ? "The trash is empty" : place === "starred" ? "No starred files" : "No files here yet"}</div>
      <p className="mx-auto mt-1.5 max-w-sm text-[12.5px] text-faint">
        {searching
          ? "Try other words, or clear the filters."
          : place === "trash"
            ? "Files you move to the trash wait here until you delete them for good."
            : place === "starred"
              ? "Star a file to keep it at hand."
              : "Pick a template, use the buttons in the sidebar, drop a file here, or ask the co-creator to write something."}
      </p>
    </div>
  );
}

/* ---------------- what you can do with a file ---------------- */

export function FileMenu({ f, align = "right" }: { f: CoworkFile; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState<"" | "move" | "tags" | "rename">("");
  const [confirm, setConfirm] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const folders = useCowork((s) => s.folders);
  const toast = useStore((s) => s.toast);
  useDismiss(open, ref, () => (setOpen(false), setSub("")));
  const close = () => (setOpen(false), setSub(""));
  const exportAs = async (fmt: string) => {
    close();
    try {
      const io = await import("./io");
      await io.exportFile(f, fmt);
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`, "error");
    }
  };
  const item = "flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-[12.5px] text-muted hover:bg-hover hover:text-fg";
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} className={cx("grid size-7 place-items-center rounded-md border border-line bg-panel/90 text-faint hover:text-fg", !open && "opacity-0 group-hover:opacity-100 focus:opacity-100")} aria-label={`More for ${f.title}`} aria-expanded={open}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      <PopoverPanel open={open} role="menu" origin={align === "right" ? "top right" : "top left"} className={cx("top-9 z-30 w-56 p-1.5", align === "right" ? "right-0" : "left-0")}>
        {sub === "move" ? (
          <>
            <button className={item} onClick={() => (patchMeta(f.id, { folder: null }), close())}>
              <IconFolder size={14} /> No folder
            </button>
            {folders.map((x) => (
              <button key={x.id} className={cx(item, x.id === f.folder && "text-fg")} onClick={() => (patchMeta(f.id, { folder: x.id }), close())}>
                <IconFolder size={14} />
                <span className="truncate">{folderPath(x.id).map((p) => p.name).join(" / ")}</span>
              </button>
            ))}
            {!folders.length && <p className="px-2.5 py-2 text-[12px] text-faint">Make a folder in the sidebar first.</p>}
          </>
        ) : sub === "tags" || sub === "rename" ? (
          <form
            className="p-1"
            onSubmit={(e) => {
              e.preventDefault();
              const v = String(new FormData(e.currentTarget).get("v") ?? "");
              if (sub === "tags")
                patchMeta(f.id, {
                  tags: [...new Set(v.split(/[,#]/).map((t) => t.trim().toLowerCase().replace(/\s+/g, "-")).filter(Boolean))].slice(0, 12),
                });
              else if (v.trim()) patchMeta(f.id, { title: v.trim().slice(0, 200) });
              close();
            }}
          >
            <input name="v" autoFocus defaultValue={sub === "tags" ? f.tags.join(", ") : f.title} placeholder={sub === "tags" ? "research, q3, draft" : "Title"} className="h-8 w-full rounded-md border border-line-strong bg-bg px-2 text-[12.5px] outline-none focus:border-tint/30" />
            <p className="mt-1.5 px-0.5 text-[11px] text-faint">{sub === "tags" ? "Separate tags with commas. Enter saves." : "Enter saves."}</p>
          </form>
        ) : (
          <>
            {!f.trashed && (
              <>
                <button className={item} onClick={() => (openFile(f.id), close())}>
                  Open
                </button>
                <button className={item} onClick={() => setSub("rename")}>
                  Rename
                </button>
                <button className={item} onClick={() => (duplicateFile(f.id), toast("Duplicated.", "success"), close())}>
                  Duplicate
                </button>
                <button className={item} onClick={() => setSub("move")}>
                  Move to folder…
                </button>
                <button className={item} onClick={() => setSub("tags")}>
                  Tags…
                </button>
                <div className="my-1 h-px bg-line" />
                {EXPORTS[f.kind].map((x) => (
                  <button key={x} className={item} onClick={() => void exportAs(x)}>
                    <IconDownload size={13} /> Download {x === "png" && f.kind === "slides" ? ".zip of images" : x === "md" && f.kind === "canvas" ? "outline (.md)" : `.${x}`}
                  </button>
                ))}
                <div className="my-1 h-px bg-line" />
                <button className={cx(item, "hover:text-bad")} onClick={() => (trashFile(f.id), close())}>
                  Move to trash
                </button>
              </>
            )}
            {f.trashed && (
              <>
                <button className={item} onClick={() => (patchMeta(f.id, { trashed: false }), close())}>
                  Restore
                </button>
                <button className={cx(item, "text-bad")} onClick={() => (setConfirm(true), close())}>
                  Delete forever
                </button>
              </>
            )}
          </>
        )}
      </PopoverPanel>
      <ConfirmDialog
        open={confirm}
        title={`Delete “${f.title}” forever?`}
        body="The file and its version history are removed from this computer and from your account. This can't be undone."
        confirmLabel="Delete forever"
        onCancel={() => setConfirm(false)}
        onConfirm={() => (deleteForever(f.id), setConfirm(false))}
      />
    </div>
  );
}
