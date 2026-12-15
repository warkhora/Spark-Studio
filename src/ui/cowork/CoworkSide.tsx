/* The sidebar while in Spark Cowork: new files, places, folders, and what's open. */

import { useState } from "react";
import type { CoworkKind } from "@/core/cowork/types";
import { closeTab, createFile, createFolder, deleteFolder, openFile, renameFolder, showHub, useCowork, type HubPlace } from "@/state/cowork";
import { IconClock, IconFolder, IconPlus, IconStar, IconTrash, IconX } from "../icons";
import { ConfirmDialog, cx } from "../primitives";
import { KindIcon, KIND_SHORT } from "./kind";

const PLACES: [HubPlace, string, typeof IconClock][] = [
  ["home", "All files", IconFolder],
  ["recent", "Recent", IconClock],
  ["starred", "Starred", IconStar],
  ["trash", "Trash", IconTrash],
];

export function CoworkSide() {
  const hub = useCowork((s) => s.hub);
  const active = useCowork((s) => s.active);
  const folders = useCowork((s) => s.folders);
  const tabs = useCowork((s) => s.tabs);
  const files = useCowork((s) => s.files);
  const [naming, setNaming] = useState<{ id: string | null; parent: string | null; name: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const go = (place: HubPlace, folder: string | null = null) => {
    useCowork.setState((s) => ({ hub: { ...s.hub, place, folder, query: "", tag: null } }));
    showHub();
  };
  const make = (kind: CoworkKind) => createFile(kind, { template: `${kind === "doc" ? "doc" : kind === "slides" ? "slides" : "sheet"}-blank` });

  const tree = (parent: string | null, depth: number): React.ReactNode =>
    folders
      .filter((f) => f.parent === parent)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((f) => (
        <div key={f.id}>
          {naming?.id === f.id ? (
            <NameInput value={naming.name} depth={depth} onDone={(name) => (name && renameFolder(f.id, name), setNaming(null))} />
          ) : (
            <div
              className={cx("group flex h-8 cursor-pointer items-center gap-2 rounded-lg pr-1.5 text-[13px] transition-colors", hub.place === "folder" && hub.folder === f.id && !active ? "bg-hover text-fg" : "text-muted hover:bg-hover/60 hover:text-fg")}
              style={{ paddingLeft: 10 + depth * 14 }}
              onClick={() => go("folder", f.id)}
              onDoubleClick={() => setNaming({ id: f.id, parent: f.parent, name: f.name })}
              title="Double-click to rename"
            >
              <IconFolder size={14} className="flex-none text-faint" />
              <span className="flex-1 truncate">{f.name}</span>
              <button className="hidden size-5 place-items-center rounded text-dim hover:text-fg group-hover:grid" title="New folder inside" aria-label={`New folder in ${f.name}`} onClick={(e) => (e.stopPropagation(), setNaming({ id: null, parent: f.id, name: "" }))}>
                <IconPlus size={12} />
              </button>
              <button className="hidden size-5 place-items-center rounded text-dim hover:text-bad group-hover:grid" title="Remove folder" aria-label={`Remove ${f.name}`} onClick={(e) => (e.stopPropagation(), setRemoving(f.id))}>
                <IconX size={12} />
              </button>
            </div>
          )}
          {tree(f.id, depth + 1)}
          {naming && naming.id === null && naming.parent === f.id && <NameInput value="" depth={depth + 1} onDone={(name) => (name && createFolder(name, f.id), setNaming(null))} />}
        </div>
      ));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid grid-cols-3 gap-1.5 px-2.5 pb-2">
        {(["doc", "slides", "sheet"] as const).map((k) => (
          <button
            key={k}
            onClick={() => make(k)}
            className="flex h-14 flex-col items-center justify-center gap-1 rounded-lg border border-line-strong text-[11.5px] text-muted transition-colors hover:bg-hover hover:text-fg"
            title={`New Spark ${KIND_SHORT[k]} file`}
          >
            <KindIcon kind={k} size={18} />
            {KIND_SHORT[k]}
          </button>
        ))}
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3" aria-label="Spark Cowork">
        {PLACES.map(([p, label, Icon]) => (
          <button
            key={p}
            onClick={() => go(p)}
            className={cx("flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13px] transition-colors", hub.place === p && !active ? "bg-hover text-fg" : "text-muted hover:bg-hover/60 hover:text-fg")}
          >
            <Icon size={14} className="flex-none text-faint" />
            {label}
          </button>
        ))}

        <div className="mt-3 flex items-center justify-between px-2.5 pb-1">
          <span className="text-[11px] font-medium uppercase tracking-wider text-dim">Folders</span>
          <button onClick={() => setNaming({ id: null, parent: null, name: "" })} className="grid size-5 place-items-center rounded text-dim hover:text-fg" title="New folder" aria-label="New folder">
            <IconPlus size={13} />
          </button>
        </div>
        {tree(null, 0)}
        {naming && naming.id === null && naming.parent === null && <NameInput value="" depth={0} onDone={(name) => (name && createFolder(name, null), setNaming(null))} />}
        {!folders.length && !naming && <p className="px-2.5 text-[12px] text-dim">No folders yet.</p>}

        {tabs.length > 0 && (
          <>
            <div className="mt-3 px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wider text-dim">Open</div>
            {tabs.map((id) => {
              const f = files[id];
              if (!f) return null;
              return (
                <div
                  key={id}
                  onClick={() => openFile(id)}
                  className={cx("group flex h-8 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-[13px] transition-colors", active === id ? "bg-hover text-fg" : "text-muted hover:bg-hover/60 hover:text-fg")}
                >
                  <KindIcon kind={f.kind} size={14} className="flex-none" />
                  <span className="flex-1 truncate">{f.title}</span>
                  <button className="hidden size-5 place-items-center rounded text-dim hover:text-fg group-hover:grid" aria-label={`Close ${f.title}`} onClick={(e) => (e.stopPropagation(), closeTab(id))}>
                    <IconX size={12} />
                  </button>
                </div>
              );
            })}
          </>
        )}
      </nav>
      <ConfirmDialog
        open={removing !== null}
        title="Remove this folder?"
        body="The folder goes away. Its files and folders move up one level; nothing is deleted."
        confirmLabel="Remove folder"
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) deleteFolder(removing);
          if (hub.folder === removing) go("home");
          setRemoving(null);
        }}
      />
    </div>
  );
}

function NameInput({ value, depth, onDone }: { value: string; depth: number; onDone: (name: string) => void }) {
  const [v, setV] = useState(value);
  return (
    <div className="flex h-8 items-center gap-2 pr-1.5" style={{ paddingLeft: 10 + depth * 14 }}>
      <IconFolder size={14} className="flex-none text-faint" />
      <input
        autoFocus
        value={v}
        placeholder="Folder name"
        onChange={(e) => setV(e.target.value)}
        onBlur={() => onDone(v.trim())}
        onKeyDown={(e) => {
          if (e.key === "Enter") onDone(v.trim());
          if (e.key === "Escape") onDone("");
        }}
        className="h-6 min-w-0 flex-1 rounded border border-line-strong bg-bg px-1.5 text-[13px] outline-none focus:border-tint/30"
      />
    </div>
  );
}
