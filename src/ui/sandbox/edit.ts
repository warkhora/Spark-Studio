/* What every tool around the scene does: change the file, or tell the frame. */

import { create } from "zustand";
import { SCENE_FILE, type SceneDoc } from "@/sandbox3d/types";
import { readScene, sceneFrame, sceneText } from "@/state/sandbox";
import { useStore } from "@/state/store";

/* ---------------- undo ---------------- */

interface Steps {
  past: string[];
  future: string[];
  /** scene.json as these steps left it: once Spark has changed it, they no longer fit */
  last: string;
  at: number;
}
/** by conversation */
export const useSceneSteps = create<{ steps: Record<string, Steps | undefined> }>(() => ({ steps: {} }));

const put = (sid: string, s: Steps) => useSceneSteps.setState((x) => ({ steps: { ...x.steps, [sid]: s } }));
const fitting = (sid: string, now: string | undefined) => {
  const s = useSceneSteps.getState().steps[sid];
  return s && s.last === now ? s : undefined;
};

function note(sid: string, before: string | undefined, after: string) {
  if (before === undefined || before === after) return;
  const s = fitting(sid, before);
  // dragging a number is one step
  const same = !!s && Date.now() - s.at < 600;
  put(sid, { past: same ? s.past : [...(s?.past ?? []), before].slice(-60), future: [], last: after, at: Date.now() });
}

export function stepScene(dir: "undo" | "redo") {
  const st = useStore.getState();
  if (st.running === st.activeId) return;
  const now = st.files[SCENE_FILE]?.content;
  const s = fitting(st.activeId, now);
  const from = dir === "undo" ? s?.past : s?.future;
  if (!s || !from?.length || now === undefined) return;
  const to = from.at(-1)!;
  const rest = from.slice(0, -1);
  put(st.activeId, { past: dir === "undo" ? rest : [...s.past, now], future: dir === "undo" ? [...s.future, now] : rest, last: to, at: 0 });
  st.setFileContent(SCENE_FILE, to);
}

/** change scene.json */
export function editScene(fn: (s: SceneDoc) => void) {
  const st = useStore.getState();
  const { scene, problems } = readScene(st.files);
  if (problems.some((p) => p.startsWith(SCENE_FILE))) return st.toast("scene.json can't be read. Fix it in the Files tab first.", "error");
  fn(scene);
  const text = sceneText(scene);
  note(st.activeId, st.files[SCENE_FILE]?.content, text);
  st.setFileContent(SCENE_FILE, text);
}

/** a command for the running scene; never throws */
export const tellFrame = (sid: string, cmd: string, args?: unknown): Promise<unknown> =>
  sceneFrame(sid)
    .call(cmd, args)
    .catch(() => undefined);

/** a GLB file of one asset, or of the whole scene */
export async function saveGlb(sid: string, name: string, spec?: unknown) {
  try {
    const r = await sceneFrame(sid).call<{ data: ArrayBuffer }>("glb", { spec });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([r.data], { type: "model/gltf-binary" }));
    a.download = `${name}.glb`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } catch (e) {
    useStore.getState().toast((e as Error).message, "error");
  }
}
