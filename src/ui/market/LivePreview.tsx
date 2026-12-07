/* A project, running. It may be a stranger's, so it gets the sandbox without pop-ups, dialogs
   or downloads (and, like every preview, without Spark's own origin). */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { SCENE_FILE } from "@/sandbox3d/types";
import { desktop } from "@/core/platform";
import type { Files } from "@/core/workspace/vfs";
import { closeFrame, moveTo, sceneFrame } from "@/state/sandbox";
import { buildTarget, PREVIEW_ALLOW, type Built } from "../builder/sandbox";

const SANDBOX = "allow-scripts allow-forms allow-pointer-lock";

export function LivePreview({ id, files, onReady }: { id: string; files: Files; onReady?: () => void }) {
  return files[SCENE_FILE] && desktop ? <Scene id={id} files={files} onReady={onReady} /> : <Site id={id} files={files} onReady={onReady} />;
}

function Scene({ id, files, onReady }: { id: string; files: Files; onReady?: () => void }) {
  const slot = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const sid = `market-${id}`;
  const ready = useRef(onReady);
  ready.current = onReady;
  useLayoutEffect(() => {
    const f = sceneFrame(sid);
    moveTo(slot.current!, f.el);
    let live = true;
    f.sync(files)
      .then(() => f.call("play"))
      .then(() => live && ready.current?.())
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
      closeFrame(sid);
    };
  }, [sid, files]);
  return (
    <div className="absolute inset-0 bg-[#d9dade]">
      <div ref={slot} className="absolute inset-0" />
      {error && <Trouble text={error} />}
    </div>
  );
}

function Site({ id, files, onReady }: { id: string; files: Files; onReady?: () => void }) {
  const [built, setBuilt] = useState<Built | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setBuilt(null);
    setError("");
    buildTarget({ key: `market:${id}`, storageKey: "spark.market.preview", files, server: null, root: null })
      .then((b) => {
        if (!live) return;
        const broken = b?.problems.find((p) => p.kind === "build");
        if (!b) setError("There's no page to show: this project has no index.html.");
        else if (broken) setError(`It doesn't build: ${broken.text}`);
        else setBuilt(b);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [id, files]);
  return (
    <div className="absolute inset-0 bg-white">
      {built && <iframe title="Live preview" sandbox={SANDBOX} allow={PREVIEW_ALLOW} src={built.url ?? undefined} srcDoc={built.html ?? undefined} onLoad={onReady} className="absolute inset-0 size-full border-0" />}
      {error && <Trouble text={error} />}
    </div>
  );
}

const Trouble = ({ text }: { text: string }) => <div className="absolute inset-0 grid place-items-center bg-bg p-6 text-center text-[12.5px] text-muted">{text.slice(0, 300)}</div>;
