import { useEffect, useMemo, useRef, useState } from "react";
import { kindOfProject, LIMITS, publishable, TAGS } from "@/core/market/pack";
import { desktop } from "@/core/platform";
import { toSkillMd } from "@/core/skills/skills";
import type { Files } from "@/core/workspace/vfs";
import { useAccount } from "@/state/account";
import { ownThemes, useMarket, type Publishing } from "@/state/market";
import { sessionFiles, useStore } from "@/state/store";
import { Select } from "../pickers";
import { Button, cx, Field, inputCls, Modal, Segmented } from "../primitives";
import { ThemePreview } from "../settings/ThemeStudio";
import { blobOf, pictures } from "./images";
import { LivePreview } from "./LivePreview";

const NAME = "spark.market.name";
const bump = (v: string) => v.replace(/(\d+)(?!.*\d)/, (n) => String(Number(n) + 1));

export function PublishModal() {
  const publishing = useMarket((s) => s.publishing);
  const close = useMarket((s) => s.publish);
  // what it shows while it closes
  const last = useRef(publishing);
  if (publishing) last.current = publishing;
  return (
    <Modal open={!!publishing} onClose={() => close(null)} title={last.current?.item ? "Publish an update" : "Publish to the Marketplace"} width="max-w-[760px]">
      {last.current && <Form p={last.current} />}
    </Modal>
  );
}

function Form({ p }: { p: Publishing }) {
  const user = useAccount((s) => s.user);
  const setModal = useStore((s) => s.setModal);
  const close = useMarket((s) => s.publish);
  if (!user)
    return (
      <div className="px-6 py-10 text-center">
        <p className="mx-auto max-w-[380px] text-[13.5px] leading-relaxed text-muted">Publishing needs a Spark account, so that only you can change or remove what you publish. Looking around and importing doesn't.</p>
        <Button
          variant="primary"
          className="mt-5"
          onClick={() => {
            close(null);
            setModal("settings", "account");
          }}
        >
          Sign in
        </Button>
      </div>
    );
  return <Fields p={p} uid={user.uid} name={user.name} />;
}

function Fields({ p, uid, name }: { p: Publishing; uid: string; name: string }) {
  const close = useMarket((s) => s.publish);
  const put = useMarket((s) => s.put);
  const toast = useStore((s) => s.toast);
  const sessions = useStore((s) => s.sessions);
  const skills = useStore((s) => s.settings.skills);
  const old = p.item;

  const [type, setType] = useState(p.type);
  // conversations with something in them
  const ids = sessions.map((s) => s.id).join(" ");
  const withFiles = useMemo(() => new Set(ids.split(" ").filter((id) => Object.keys(sessionFiles(id)).length > 0)), [ids]);
  const projects = sessions.filter((s) => withFiles.has(s.id));
  const active = useStore((s) => s.activeId);
  const [sid, setSid] = useState(() => [p.sid, active, projects[0]?.id].find((x) => x && withFiles.has(x)) ?? "");
  const [skillId, setSkillId] = useState(() => p.skillId ?? skills.find((s) => s.name === old?.title)?.id ?? skills[0]?.id ?? "");
  const skill = skills.find((s) => s.id === skillId);
  const session = sessions.find((s) => s.id === sid);
  const customs = useStore((s) => s.settings.customThemes);
  const themes = useMemo(() => ownThemes(customs), [customs]);
  const current = useStore((s) => s.settings.theme);
  const [themeId, setThemeId] = useState<string>(() => p.themeId ?? (themes.find((t) => t.name === old?.title) ?? themes.find((t) => t.id === current) ?? themes[0])?.id ?? "");
  const theme = themes.find((t) => t.id === themeId);

  const files = useMemo<Files>(() => (sid ? sessionFiles(sid) : {}), [sid]);
  const found = useMemo(() => publishable(files), [files]);
  const [allowed, setAllowed] = useState<string[]>([]);
  const chosen = useMemo(() => Object.fromEntries(Object.entries(found.files).filter(([path]) => !found.suspicious.includes(path) || allowed.includes(path))), [found, allowed]);
  const bytes = Object.values(chosen).reduce((n, t) => n + t.length, 0);

  const [title, setTitle] = useState<string | null>(old?.title ?? null);
  const [description, setDescription] = useState<string | null>(old?.description ?? null);
  const [tags, setTags] = useState<string[]>(old?.tags ?? []);
  const [version, setVersion] = useState(old ? bump(old.version) : "1.0");
  const [author, setAuthor] = useState(() => old?.authorName ?? localStorage.getItem(NAME) ?? (name.includes("@") ? "" : name));
  const [cover, setCover] = useState<{ thumb: string; cover: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // suggestions until something is typed
  const shownTitle = title ?? (type === "skill" ? (skill?.name ?? "") : type === "theme" ? (theme?.name ?? "") : session && session.title !== "New session" ? session.title : "").slice(0, LIMITS.title);
  const shownDescription = description ?? (type === "skill" ? (skill?.description ?? "") : "");

  const nothing = type === "project" ? !Object.keys(chosen).length : type === "theme" ? !theme : !skill;

  const submit = async () => {
    if (busy) return;
    const t = shownTitle.trim();
    const who = author.trim();
    if (nothing) return setError(type === "project" ? "Open a conversation with a project first." : type === "theme" ? "Make a theme first, in Settings, Appearance." : "Make a skill first, in Settings, Skills.");
    if (!t) return setError("Give it a title.");
    if (type !== "theme" && !shownDescription.trim()) return setError("Describe what it is, so people know why they'd want it.");
    if (who.length < 2) return setError("Fill in the name people will see.");
    setBusy(true);
    setError("");
    try {
      localStorage.setItem(NAME, who);
      const cloud = await import("@/state/marketCloud");
      const item = await cloud.publish({
        item: old ?? null,
        type,
        kind: type === "project" ? kindOfProject(files) : undefined,
        theme: type === "theme" ? theme : undefined,
        title: t,
        description: shownDescription.trim(),
        tags: type === "theme" ? [] : tags,
        version: version.trim() || "1.0",
        authorName: who,
        thumb: cover?.thumb ?? old?.thumb ?? "",
        cover: cover?.cover ?? (old?.hasCover ? await cloud.cover(old) : ""),
        files: type === "project" ? Object.keys(chosen).length : 1,
        bytes: type === "project" ? bytes : type === "theme" ? 0 : (skill?.body.length ?? 0),
        value: type === "project" ? { files: chosen } : type === "theme" ? { theme } : { skill: toSkillMd(skill!) },
      });
      put(item);
      useStore.getState().setView("market");
      toast(old ? "Your update is published." : "Published. Everyone can find it in the Marketplace now.", "success");
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-5 px-6 py-5">
        {!old && (
          <div>
            <Segmented
              value={type}
              onChange={(t) => {
                setType(t);
                setCover(null);
                setError("");
              }}
              options={[
                { value: "project", label: "Project" },
                { value: "theme", label: "Theme" },
                { value: "skill", label: "Skill" },
              ]}
            />
          </div>
        )}

        {type === "project" ? (
          projects.length ? (
            <div>
              <span className="mb-1.5 block text-[12px] font-medium text-muted">Which project</span>
              <Select
                ariaLabel="Which project"
                value={sid}
                onChange={(v) => {
                  setSid(v);
                  setCover(null);
                  setAllowed([]);
                }}
                options={projects.map((s) => ({ value: s.id, label: s.title }))}
              />
              <p className="mt-1.5 text-[12px] text-faint">
                {Object.keys(chosen).length === 1 ? "1 file" : `${Object.keys(chosen).length} files`}, {bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`}. Pictures from a connected folder aren't included.
              </p>
              {found.suspicious.length > 0 && (
                <div className="mt-2.5 rounded-lg border border-warn/30 px-3.5 py-3 text-[12.5px]">
                  <p className="text-warn-fg">These look like they hold a password or an API key, so they're left out:</p>
                  <ul className="mt-1.5 grid gap-1">
                    {found.suspicious.map((path) => (
                      <li key={path}>
                        <label className="flex items-center gap-2 text-muted">
                          <input type="checkbox" checked={allowed.includes(path)} onChange={(e) => setAllowed((a) => (e.target.checked ? [...a, path] : a.filter((x) => x !== path)))} />
                          <span className="truncate font-mono text-[12px]">{path}</span>
                          <span className="flex-none text-faint">{allowed.includes(path) ? "will be public" : "include anyway"}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <p className="text-[13px] text-muted">No conversation has any files yet. Build something first, then publish it.</p>
          )
        ) : type === "theme" ? (
          theme ? (
            <div>
              <span className="mb-1.5 block text-[12px] font-medium text-muted">Which theme</span>
              <Select ariaLabel="Which theme" value={themeId} onChange={setThemeId} options={themes.map((t) => ({ value: t.id, label: t.name }))} />
              <div className="mt-3 max-w-[500px]">
                <ThemePreview draft={theme} />
              </div>
            </div>
          ) : (
            <p className="text-[13px] text-muted">You haven't made a theme yet. Make one in Settings, Appearance.</p>
          )
        ) : skills.length ? (
          <div>
            <span className="mb-1.5 block text-[12px] font-medium text-muted">Which skill</span>
            <Select ariaLabel="Which skill" value={skillId} onChange={setSkillId} options={skills.map((s) => ({ value: s.id, label: s.name }))} />
          </div>
        ) : (
          <p className="text-[13px] text-muted">You have no skills yet. Make one in Settings, Skills.</p>
        )}

        {!nothing && type !== "theme" && <Cover key={`${type}:${sid}`} id={uid} files={type === "project" ? files : null} value={cover?.cover ?? old?.thumb ?? ""} onChange={setCover} auto={!old?.hasCover} />}

        <div className="grid gap-4 sm:grid-cols-[1fr_110px]">
          <Field label="Title">
            <input className={inputCls} value={shownTitle} maxLength={LIMITS.title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label="Version">
            <input className={inputCls} value={version} maxLength={LIMITS.version} onChange={(e) => setVersion(e.target.value)} />
          </Field>
        </div>
        <Field label="Description">
          <textarea
            className={cx(inputCls, "h-auto resize-y py-2 leading-relaxed")}
            rows={4}
            maxLength={LIMITS.description}
            value={shownDescription}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={type === "theme" ? "Optional. What it's for, or what inspired it" : type === "project" ? "What it does, how to use it, what you'd change" : "When to use it, and what Spark does then"}
          />
        </Field>
        <div hidden={type === "theme"}>
          <span className="mb-1.5 block text-[12px] font-medium text-muted">Tags</span>
          <div className="flex flex-wrap gap-1.5">
            {TAGS.map((t) => {
              const on = tags.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={on}
                  disabled={!on && tags.length >= LIMITS.tags}
                  onClick={() => setTags(on ? tags.filter((x) => x !== t) : [...tags, t])}
                  className={cx("h-7 rounded-lg border px-2.5 text-[12.5px] transition-colors disabled:opacity-40", on ? "border-fg bg-fg text-bg" : "border-line-strong text-muted hover:text-fg")}
                >
                  {t}
                </button>
              );
            })}
          </div>
        </div>
        <Field label="Your name" hint="Shown next to it. Your email address never is.">
          <input className={inputCls} value={author} maxLength={LIMITS.author} onChange={(e) => setAuthor(e.target.value)} />
        </Field>
      </div>
      <footer className="sticky bottom-0 flex items-center gap-3 border-t border-line bg-panel px-6 py-3.5">
        <p className={cx("min-w-0 flex-1 text-[12.5px]", error ? "text-bad-fg" : "text-faint")} role={error ? "alert" : undefined}>
          {error || "Anyone can see it and make a copy. You can remove it later."}
        </p>
        <Button type="button" variant="ghost" onClick={() => close(null)}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={busy || nothing}>
          {busy ? "Publishing" : old ? "Publish update" : "Publish"}
        </Button>
      </footer>
    </form>
  );
}

/** the picture people see: taken from the running project, or your own */
function Cover({ id, files, value, onChange, auto }: { id: string; files: Files | null; value: string; onChange: (p: { thumb: string; cover: string } | null) => void; auto: boolean }) {
  const toast = useStore((s) => s.toast);
  const [live, setLive] = useState(!!files && auto && !!desktop);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const use = async (b: Blob) => {
    window.clearTimeout(timer.current);
    try {
      onChange(await pictures(b));
      setLive(false);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const take = async () => {
    const el = box.current;
    if (!el || !desktop) return;
    el.scrollIntoView({ block: "nearest" });
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    const r = el.getBoundingClientRect();
    const url = await desktop.capture({ x: r.x + 2, y: r.y + 2, width: r.width - 4, height: r.height - 4 }).catch(() => null);
    if (url) await use(blobOf(url));
    else toast("Couldn't take the picture. Choose one of your own instead.", "error");
  };
  const ready = () => {
    window.clearTimeout(timer.current);
    // long enough for pictures to load and things to move into place
    if (!value) timer.current = window.setTimeout(() => void take(), 2600);
  };

  return (
    <div>
      <span className="mb-1.5 block text-[12px] font-medium text-muted">Picture</span>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2.5">
        {(live || value) && (
          <div ref={box} className="relative aspect-[16/10] w-full max-w-[500px] scroll-mb-20 overflow-hidden rounded-xl border border-line bg-raised">
            {live && files ? <LivePreview id={`publish-${id}`} files={files} onReady={ready} /> : <img src={value} alt="" className="size-full object-cover object-top" />}
          </div>
        )}
        <div className={cx("flex min-w-[150px] flex-1 gap-2", live || value ? "flex-col items-start" : "items-center")}>
          {files && desktop && (
            <Button type="button" size="sm" onClick={() => (live ? void take() : setLive(true))}>
              {live ? "Take the picture now" : "Take another"}
            </Button>
          )}
          <Button type="button" size="sm" onClick={() => input.current?.click()}>
            Choose your own
          </Button>
          {!files && !value && <span className="text-[12px] text-faint">Optional. PNG, JPG or WebP.</span>}
          {live && <span className="text-[12px] text-faint">{value ? "Set it up how you like, then take the picture." : "Taking a picture in a moment"}</span>}
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void use(f);
        }}
      />
    </div>
  );
}
