/* Settings → Appearance → Create Custom Theme.
   A 2–4 stop gradient with direction/angle, saturation and surface-tint
   controls. Dark or light is chosen, or goes by how bright the colours are. */

import { memo, useMemo, useState, type CSSProperties } from "react";
import { classifyTheme, DIRECTION_PRESETS, gradientCss, newCustomTheme, themeVars, type CustomTheme, type StopCount, type ThemeBase } from "@/core/theme";
import { SHARED_THEME } from "@/core/market/pack";
import { useMarket } from "@/state/market";
import { useStore } from "@/state/store";
import { brandLogoSrc } from "../BrandLogo";
import { IconPlus, IconUpload } from "../icons";
import { ColorPicker } from "../pickers";
import { Button, cx, inputCls, Segmented } from "../primitives";

type Draft = Omit<CustomTheme, "id" | "createdAt"> & { id?: CustomTheme["id"]; createdAt?: number };

const uid = () => (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2)).replace(/-/g, "").slice(0, 10);

export const ThemeStudio = memo(function ThemeStudio() {
  const theme = useStore((s) => s.settings.theme);
  const customs = useStore((s) => s.settings.customThemes);
  const save = useStore((s) => s.saveCustomTheme);
  const toast = useStore((s) => s.toast);
  const setModal = useStore((s) => s.setModal);
  const publish = useMarket((s) => s.publish);
  const editing = customs.find((t) => t.id === theme);
  const [draft, setDraft] = useState<Draft | null>(null);

  if (!draft)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => setDraft(newCustomTheme())}>
          <IconPlus size={13} /> Create custom theme
        </Button>
        {editing && <Button onClick={() => setDraft({ ...editing, stops: [...editing.stops] })}>Edit “{editing.name}”</Button>}
        {editing && !editing.id.startsWith(SHARED_THEME) && (
          <Button
            onClick={() => {
              setModal(null);
              publish({ type: "theme", themeId: editing.id });
            }}
          >
            <IconUpload size={13} /> Share in the Marketplace
          </Button>
        )}
      </div>
    );

  return (
    <Generator
      draft={draft}
      setDraft={setDraft}
      onCancel={() => setDraft(null)}
      onSave={() => {
        const t: CustomTheme = { ...draft, id: draft.id ?? (`custom:${uid()}` as const), createdAt: draft.createdAt ?? Date.now(), name: draft.name.trim().slice(0, 40) || "Custom theme" };
        save(t);
        toast(`“${t.name}” saved and applied — ${classifyTheme(t) === "light" ? "light" : "dark"} mode.`, "success");
        setDraft(null);
      }}
    />
  );
});

function Generator({ draft, setDraft, onCancel, onSave }: { draft: Draft; setDraft: (d: Draft) => void; onCancel: () => void; onSave: () => void }) {
  const set = (p: Partial<Draft>) => setDraft({ ...draft, ...p });
  const mode = classifyTheme(draft);
  const preset = draft.shape === "radial" ? "radial" : (DIRECTION_PRESETS.find((d) => d.shape === "linear" && d.angle === draft.angle)?.id ?? null);

  return (
    <div className="theme-studio rounded-2xl border border-line-strong bg-bg/40 p-4">
      <div className="mb-4 flex items-center gap-2">
        <div className="text-[13.5px] font-medium">{draft.id ? "Edit custom theme" : "Create custom theme"}</div>
        <span className={cx("ml-auto rounded-full border px-2 py-0.5 text-[11px] font-medium", mode === "light" ? "border-line-strong bg-white text-slate-900" : "border-line-strong bg-black/60 text-white")}>
          {mode === "light" ? "Light" : "Dark"}
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_280px]">
        <div className="min-w-0 space-y-4">
          {/* stops */}
          <div>
            <div className="mb-2 flex items-center gap-3">
              <span className="text-[12px] font-medium text-muted">Colors</span>
              <Segmented
                size="sm"
                value={String(draft.stopCount) as "1" | "2" | "3" | "4"}
                onChange={(v) => set({ stopCount: Number(v) as StopCount })}
                options={[
                  { value: "1", label: "1" },
                  { value: "2", label: "2" },
                  { value: "3", label: "3" },
                  { value: "4", label: "4" },
                ]}
              />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className={cx("transition-opacity", i >= draft.stopCount && "pointer-events-none opacity-30")} aria-hidden={i >= draft.stopCount}>
                  <div className="mb-1 text-[11px] text-faint">Color {i + 1}</div>
                  <ColorPicker label={`Color ${i + 1}`} value={draft.stops[i]} onChange={(hex) => set({ stops: draft.stops.map((c, j) => (j === i ? hex : c)) })} />
                </div>
              ))}
            </div>
          </div>

          {/* direction */}
          <div>
            <div className="mb-2 text-[12px] font-medium text-muted">Direction{draft.stopCount === 1 && <span className="ml-1.5 font-normal text-faint">(one color is solid)</span>}</div>
            <div className="flex flex-wrap gap-1.5">
              {DIRECTION_PRESETS.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  aria-pressed={preset === d.id}
                  onClick={() => set({ shape: d.shape, angle: d.angle })}
                  className={cx(
                    "flex h-8 items-center gap-2 rounded-lg border px-2.5 text-[12px] transition-colors",
                    preset === d.id ? "border-tint/40 bg-hover text-fg" : "border-line text-muted hover:border-line-strong hover:text-fg"
                  )}
                >
                  <DirectionGlyph shape={d.shape} angle={d.angle} />
                  {d.label}
                </button>
              ))}
            </div>
            <Slider
              label="Angle"
              value={draft.angle}
              min={0}
              max={360}
              suffix="°"
              disabled={draft.shape === "radial"}
              onChange={(angle) => set({ angle, shape: "linear" })}
            />
          </div>

          <Slider label="Saturation" value={draft.saturation} min={0} max={200} suffix="%" onChange={(saturation) => set({ saturation })} />
          <Slider label="Tint of buttons and lines" value={draft.intensity} min={0} max={100} suffix="%" onChange={(intensity) => set({ intensity })} />

          <div>
            <div className="mb-2 text-[12px] font-medium text-muted">Base</div>
            <Segmented<ThemeBase>
              size="sm"
              value={draft.base}
              onChange={(base) => set({ base })}
              options={[
                { value: "auto", label: "Auto" },
                { value: "dark", label: "Dark Base" },
                { value: "light", label: "Light Base" },
              ]}
            />
            <p className="mt-2 text-[11.5px] leading-relaxed text-faint">
              {draft.base === "auto" ? `Your colors are ${mode === "light" ? "bright, so text is dark" : "deep, so text is light"}.` : draft.base === "dark" ? "Light text. Bright colors are deepened to keep it readable." : "Dark text. Deep colors are lightened to keep it readable."}
            </p>
          </div>
        </div>

        <ThemePreview draft={draft} />
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <input value={draft.name} onChange={(e) => set({ name: e.target.value })} maxLength={40} placeholder="Theme name" aria-label="Theme name" className={cx(inputCls, "max-w-[240px]")} />
        <div className="flex-1" />
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" onClick={onSave}>
          {draft.id ? "Save changes" : "Save & apply"}
        </Button>
      </div>
    </div>
  );
}

export function Slider({ label, value, min, max, suffix, disabled, onChange }: { label: string; value: number; min: number; max: number; suffix: string; disabled?: boolean; onChange: (v: number) => void }) {
  return (
    <label className={cx("mt-3 block", disabled && "opacity-45")}>
      <span className="mb-1.5 flex items-center text-[12px] font-medium text-muted">
        {label}
        <span className="ml-auto font-mono text-[11px] text-faint">
          {Math.round(value)}
          {suffix}
        </span>
      </span>
      <input type="range" className="spark-range w-full" min={min} max={max} step={1} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function DirectionGlyph({ shape, angle }: { shape: "linear" | "radial"; angle: number }) {
  if (shape === "radial")
    return (
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
        <circle cx="7" cy="7" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.2" opacity=".5" />
        <circle cx="7" cy="7" r="2.2" fill="currentColor" />
      </svg>
    );
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden style={{ transform: `rotate(${angle - 90}deg)` }}>
      <path d="M2 7h9M8 3.5 11.5 7 8 10.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** a miniature Spark Studio rendered with the theme's own tokens */
export function ThemePreview({ draft, small = false }: { draft: Draft; small?: boolean }) {
  const t = draft as CustomTheme;
  const mode = classifyTheme(t);
  const panels = useStore((s) => s.settings.panelTransparency);
  const vars = useMemo(() => themeVars({ ...t, id: "custom:preview", createdAt: 0 }, panels), [t, panels]);
  const style = { ...vars, background: gradientCss(t) } as CSSProperties;
  return (
    <div className="theme-preview self-start overflow-hidden rounded-xl border border-line-strong text-fg" style={style} aria-label="Live theme preview">
      <div className={cx("flex", small ? "h-[158px]" : "h-[236px]")}>
        <div className="m-2 mr-0 flex w-[70px] flex-none flex-col gap-1.5 rounded-lg border border-line bg-surface p-2">
          <img src={brandLogoSrc("studio", mode)} alt="" className="brand-logo size-5 object-contain" key={`s-${mode}`} />
          <div className="mt-1 h-1.5 w-full rounded-full bg-raised" />
          <div className="h-1.5 w-4/5 rounded-full bg-hover" />
          <div className="h-1.5 w-3/5 rounded-full bg-raised" />
          <div className="mt-auto flex items-center gap-1">
            <img src={brandLogoSrc("buddy", mode)} alt="" className="brand-logo size-4 object-contain" key={`b-${mode}`} />
            <div className="h-1.5 flex-1 rounded-full bg-raised" />
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2 p-2.5">
          <div className="ml-auto max-w-[80%] rounded-2xl rounded-br-md border border-line bg-raised px-2.5 py-1.5 text-[11px]">Build me a landing page</div>
          <div className="max-w-[90%] text-[11px] leading-snug text-muted">
            <span className="text-fg">On it.</span> Planning the layout, then writing the files.
          </div>
          <div className={cx("glass-sample rounded-xl border border-line-strong bg-surface p-2 text-[10.5px] text-faint shadow-lg", small && "hidden")}>
            <div className="mb-1 font-medium text-fg">Tasks · 1/3</div>
            <div>✓ Plan layout</div>
            <div className="text-muted">◦ Write index.html</div>
          </div>
          <div className="mt-auto flex items-center gap-2 rounded-xl border border-line-strong bg-surface px-2 py-1.5">
            <span className="flex-1 text-[10.5px] text-dim">Message…</span>
            <span className="size-4 rounded-full bg-fg" />
          </div>
        </div>
      </div>
    </div>
  );
}
