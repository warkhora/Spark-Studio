import { useEffect, useMemo, useRef, useState } from "react";
import { SanityCheck, type CheckState, type CheckTarget } from "./SanityCheck";
import { isAdmin, OFFICIAL_NAME, reservedName } from "@/core/market/admin";
import { ADDON_MAX, kindOfProject, LIMITS, publishable, TAGS } from "@/core/market/pack";
import { isModFiles, modSummary, readMod, type Mod } from "@/core/mods/mod";
import { useMods } from "@/state/mods";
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
  return <Fields p={p} uid={user.uid} name={user.name} admin={isAdmin(user)} />;
}

function Fields({ p, uid, name, admin }: { p: Publishing; uid: string; name: string; admin: boolean }) {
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
  const modSids = useMemo(() => new Set([...withFiles].filter((id) => isModFiles(sessionFiles(id)))), [withFiles]);
  const projects = sessions.filter((s) => withFiles.has(s.id) && !modSids.has(s.id));
  // mods: a conversation that builds one, or one of yours that's installed
  const installedMods = useMods((s) => s.mods);
  const ownMods = installedMods.filter((m) => m.source.kind === "workspace" || m.source.kind === "local");
  const modChoices = [
    ...sessions.filter((s) => modSids.has(s.id)).map((s) => ({ value: `sid:${s.id}`, label: `${s.title} (conversation)` })),
    ...ownMods.filter((m) => !(m.source.kind === "workspace" && modSids.has(m.source.sid))).map((m) => ({ value: `mod:${m.manifest.id}`, label: `${m.manifest.name} (installed)` })),
  ];
  const [modKey, setModKey] = useState(() => (p.sid && modSids.has(p.sid) ? `sid:${p.sid}` : p.modId ? `mod:${p.modId}` : (modChoices[0]?.value ?? "")));
  const modRead = useMemo((): { mod?: Mod; error?: string } => {
    if (!modKey) return {};
    try {
      if (modKey.startsWith("sid:")) return { mod: readMod(Object.fromEntries(Object.entries(sessionFiles(modKey.slice(4))).map(([k, f]) => [k, f.content]))) };
      const m = installedMods.find((x) => x.manifest.id === modKey.slice(4));
      return m ? { mod: readMod(m.files) } : {};
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [modKey, installedMods]);
  // an addon: any of your mods, themes, skills and projects
  const [pack, setPack] = useState<string[]>([]);
  const active = useStore((s) => s.activeId);
  const [sid, setSid] = useState(() => [p.sid, active, projects[0]?.id].find((x) => x && withFiles.has(x) && !modSids.has(x)) ?? "");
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
  const [author, setAuthor] = useState(() => (admin ? OFFICIAL_NAME : (old?.authorName ?? localStorage.getItem(NAME) ?? (name.includes("@") ? "" : name))));
  const [cover, setCover] = useState<{ thumb: string; cover: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // suggestions until something is typed
  const shownTitle = title ?? (type === "skill" ? (skill?.name ?? "") : type === "theme" ? (theme?.name ?? "") : type === "mod" ? (modRead.mod?.manifest.name ?? "") : type === "addon" ? "" : session && session.title !== "New session" ? session.title : "").slice(0, LIMITS.title);
  const shownDescription = description ?? (type === "skill" ? (skill?.description ?? "") : type === "mod" ? (modRead.mod?.manifest.description ?? "") : "");

  /* what goes in an addon */
  const packOptions = useMemo(
    () => [
      ...ownMods.map((m) => ({ key: `mod:${m.manifest.id}`, group: "Mods", label: m.manifest.name })),
      ...sessions.filter((s) => modSids.has(s.id)).map((s) => ({ key: `modsid:${s.id}`, group: "Mods", label: `${s.title} (conversation)` })),
      ...themes.map((t) => ({ key: `theme:${t.id}`, group: "Themes", label: t.name })),
      ...skills.filter((x) => !x.id.startsWith("market-") && !x.id.startsWith("addon-")).map((x) => ({ key: `skill:${x.id}`, group: "Skills", label: x.name })),
      ...projects.map((s) => ({ key: `project:${s.id}`, group: "Projects", label: s.title })),
    ],
    [ownMods, sessions, modSids, themes, skills, projects]
  );
  const addonValue = () => {
    const out = { mods: [] as Record<string, string>[], themes: [] as unknown[], skills: [] as string[], projects: [] as { title: string; files: Record<string, string> }[] };
    const names: string[] = [];
    for (const key of pack) {
      const [kind, id] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
      if (kind === "mod") {
        const m = installedMods.find((x) => x.manifest.id === id);
        if (m) out.mods.push(readMod(m.files).files), names.push(`Mod: ${m.manifest.name}`);
      } else if (kind === "modsid") {
        const m = readMod(Object.fromEntries(Object.entries(sessionFiles(id)).map(([k, f]) => [k, f.content])));
        out.mods.push(m.files);
        names.push(`Mod: ${m.manifest.name}`);
      } else if (kind === "theme") {
        const t = themes.find((x) => x.id === id);
        if (t) out.themes.push(t), names.push(`Theme: ${t.name}`);
      } else if (kind === "skill") {
        const x = skills.find((k) => k.id === id);
        if (x) out.skills.push(toSkillMd(x)), names.push(`Skill: ${x.name}`);
      } else if (kind === "project") {
        const files = publishable(sessionFiles(id));
        if (files.suspicious.length) throw new Error(`“${sessions.find((s) => s.id === id)?.title}” has files that look like they hold a password or key. Publish it as a project first to choose what goes.`);
        out.projects.push({ title: sessions.find((s) => s.id === id)?.title ?? "Project", files: files.files });
        names.push(`Project: ${sessions.find((s) => s.id === id)?.title ?? "Project"}`);
      }
    }
    return { value: { addon: out }, names };
  };

  // the Sanity & Sandbox Check: mods and skills, and the ones in an addon
  const checkTargets = useMemo((): CheckTarget[] => {
    if (type === "mod") return modRead.mod ? [{ kind: "mod", label: modRead.mod.manifest.name, files: modRead.mod.files }] : [];
    if (type === "skill") return skill ? [{ kind: "skill", label: skill.name, skill }] : [];
    if (type !== "addon") return [];
    const out: CheckTarget[] = [];
    for (const key of pack) {
      const [kind, id] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
      if (kind === "mod") {
        const m = installedMods.find((x) => x.manifest.id === id);
        if (m) out.push({ kind: "mod", label: m.manifest.name, files: m.files });
      } else if (kind === "modsid") out.push({ kind: "mod", label: sessions.find((x) => x.id === id)?.title ?? "Mod", files: Object.fromEntries(Object.entries(sessionFiles(id)).map(([k, f]) => [k, f.content])) });
      else if (kind === "skill") {
        const x = skills.find((k) => k.id === id);
        if (x) out.push({ kind: "skill", label: x.name, skill: x });
      }
    }
    return out;
  }, [type, modRead, skill, pack, installedMods, sessions, skills]);
  const [check, setCheck] = useState<CheckState>("idle");

  const nothing = type === "project" ? !Object.keys(chosen).length : type === "theme" ? !theme : type === "mod" ? !modRead.mod : type === "addon" ? !pack.length : !skill;

  const submit = async () => {
    if (busy) return;
    const t = shownTitle.trim();
    const who = author.trim();
    if (nothing)
      return setError(
        type === "project" ? "Open a conversation with a project first." : type === "theme" ? "Make a theme first, in Settings, Appearance." : type === "mod" ? (modRead.error ?? "Make a mod first: ask Code mode, “Make me a mod that…”.") : type === "addon" ? "Choose what goes in the addon." : "Make a skill first, in Settings, Skills."
      );
    if (!t) return setError("Give it a title.");
    if (type !== "theme" && !shownDescription.trim()) return setError("Describe what it is, so people know why they'd want it.");
    if (who.length < 2) return setError("Fill in the name people will see.");
    if (!admin && reservedName(who)) return setError("That name is kept for Spark Studio's own creations. Choose another.");
    if (check === "running") return setError("Wait a moment: the Sanity & Sandbox Check is still running.");
    if (check === "failed") return setError("Fix what the Sanity & Sandbox Check found first.");
    setBusy(true);
    setError("");
    try {
      if (!admin) localStorage.setItem(NAME, who);
      const cloud = await import("@/state/marketCloud");
      const built = type === "addon" ? addonValue() : null;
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
        files: type === "project" ? Object.keys(chosen).length : type === "mod" ? Object.keys(modRead.mod!.files).length : type === "addon" ? pack.length : 1,
        bytes: type === "project" ? bytes : type === "theme" ? 0 : type === "mod" ? Object.values(modRead.mod!.files).reduce((n, t) => n + t.length, 0) : type === "addon" ? 0 : (skill?.body.length ?? 0),
        value: type === "project" ? { files: chosen } : type === "theme" ? { theme } : type === "mod" ? { mod: { files: modRead.mod!.files } } : type === "addon" ? built!.value : { skill: toSkillMd(skill!) },
        includes: type === "mod" ? modSummary(modRead.mod!.manifest) : type === "addon" ? built!.names : undefined,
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
                { value: "mod", label: "Mod" },
                { value: "theme", label: "Theme" },
                { value: "addon", label: "Addon" },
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
        ) : type === "mod" ? (
          modChoices.length ? (
            <div>
              <span className="mb-1.5 block text-[12px] font-medium text-muted">Which mod</span>
              <Select ariaLabel="Which mod" value={modKey} onChange={setModKey} options={modChoices} />
              {modRead.error ? <p className="mt-1.5 text-[12px] text-bad-fg">{modRead.error}</p> : modRead.mod && <p className="mt-1.5 text-[12px] text-faint">{modSummary(modRead.mod.manifest).join(" · ")}</p>}
            </div>
          ) : (
            <p className="text-[13px] text-muted">You haven't made a mod yet. Ask Code mode: “Make me a mod that…”.</p>
          )
        ) : type === "addon" ? (
          <div>
            <span className="mb-1.5 block text-[12px] font-medium text-muted">
              What goes in it <span className="font-normal text-faint">({pack.length} of at most {ADDON_MAX})</span>
            </span>
            {packOptions.length ? (
              <div className="grid max-h-[260px] gap-3 overflow-y-auto rounded-xl border border-line p-3 sm:grid-cols-2">
                {["Mods", "Themes", "Skills", "Projects"].map((g) => {
                  const list = packOptions.filter((o) => o.group === g);
                  if (!list.length) return null;
                  return (
                    <div key={g}>
                      <div className="text-[11.5px] font-medium text-faint">{g}</div>
                      <ul className="mt-1 grid gap-1">
                        {list.map((o) => (
                          <li key={o.key}>
                            <label className="flex items-center gap-2 text-[12.5px] text-muted">
                              <input type="checkbox" checked={pack.includes(o.key)} disabled={!pack.includes(o.key) && pack.length >= ADDON_MAX} onChange={(e) => setPack((a) => (e.target.checked ? [...a, o.key] : a.filter((x) => x !== o.key)))} />
                              <span className="truncate">{o.label}</span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-[13px] text-muted">Make a mod, a theme, a skill or a project first; an addon bundles them.</p>
            )}
            <p className="mt-1.5 text-[12px] text-faint">Install Addon puts all of them in place and turns them on in one step.</p>
          </div>
        ) : skills.length ? (
          <div>
            <span className="mb-1.5 block text-[12px] font-medium text-muted">Which skill</span>
            <Select ariaLabel="Which skill" value={skillId} onChange={setSkillId} options={skills.map((s) => ({ value: s.id, label: s.name }))} />
          </div>
        ) : (
          <p className="text-[13px] text-muted">You have no skills yet. Make one in Settings, Skills.</p>
        )}

        <SanityCheck targets={checkTargets} onState={setCheck} />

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
        {admin ? (
          <p className="rounded-lg border border-spark/30 bg-spark/[0.06] px-3.5 py-2.5 text-[12.5px] text-muted">Published as Spark Studio: it's marked as an official Spark creation and shown first in the Marketplace.</p>
        ) : (
          <Field label="Your name" hint="Shown next to it. Your email address never is.">
            <input className={inputCls} value={author} maxLength={LIMITS.author} onChange={(e) => setAuthor(e.target.value)} />
          </Field>
        )}
      </div>
      <footer className="sticky bottom-0 flex items-center gap-3 border-t border-line bg-panel px-6 py-3.5">
        <p className={cx("min-w-0 flex-1 text-[12.5px]", error ? "text-bad-fg" : "text-faint")} role={error ? "alert" : undefined}>
          {error || "Anyone can see it and make a copy. You can remove it later."}
        </p>
        <Button type="button" variant="ghost" onClick={() => close(null)}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={busy || nothing || check === "running" || check === "failed"}>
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
