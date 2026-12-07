/* What every tool around the scene does: change the file, or tell the frame. */

import { SCENE_FILE, type SceneDoc } from "@/sandbox3d/types";
import { readScene, sceneFrame, sceneText } from "@/state/sandbox";
import { useStore } from "@/state/store";

/** change scene.json */
export function editScene(fn: (s: SceneDoc) => void) {
  const st = useStore.getState();
  const { scene, problems } = readScene(st.files);
  if (problems.some((p) => p.startsWith(SCENE_FILE))) return st.toast("scene.json can't be read. Fix it in the Files tab first.", "error");
  fn(scene);
  st.setFileContent(SCENE_FILE, sceneText(scene));
}

/** a command for the running scene; never throws */
export const tellFrame = (sid: string, cmd: string, args?: unknown): Promise<unknown> =>
  sceneFrame(sid)
    .call(cmd, args)
    .catch(() => undefined);
