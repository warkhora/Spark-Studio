/* The Sanity & Sandbox Check in the publish dialog: runs by itself for mods and skills
   (and the mods and skills in an addon); anything marked as a problem has to be fixed first. */

import { useEffect, useState } from "react";
import { checkModFiles, checkSkill, sandboxRun, type Finding } from "@/core/market/sanity";
import { IconAlert, IconCheck, IconShield } from "../icons";
import { cx } from "../primitives";

export type CheckTarget = { kind: "mod"; label: string; files: Record<string, string> } | { kind: "skill"; label: string; skill: { name: string; description: string; body: string } };

export type CheckState = "idle" | "running" | "passed" | "warned" | "failed";

export function SanityCheck({ targets, onState }: { targets: CheckTarget[]; onState: (s: CheckState) => void }) {
  const key = JSON.stringify(targets.map((t) => (t.kind === "mod" ? [t.label, Object.keys(t.files).length, Object.values(t.files).reduce((n, x) => n + x.length, 0)] : [t.label, t.skill.body.length, t.skill.description])));
  const [results, setResults] = useState<{ label: string; findings: Finding[] }[]>([]);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!targets.length) {
      setResults([]);
      onState("idle");
      return;
    }
    let live = true;
    setRunning(true);
    onState("running");
    void (async () => {
      const out: { label: string; findings: Finding[] }[] = [];
      for (const t of targets) {
        if (t.kind === "skill") out.push({ label: t.label, findings: checkSkill(t.skill) });
        else {
          const { mod, findings } = checkModFiles(t.files);
          out.push({ label: t.label, findings: mod ? [...findings, ...(await sandboxRun(mod))] : findings });
        }
        if (!live) return;
      }
      setResults(out);
      setRunning(false);
      const all = out.flatMap((r) => r.findings);
      onState(all.some((f) => f.level === "error") ? "failed" : all.some((f) => f.level === "warn") ? "warned" : "passed");
    })();
    return () => {
      live = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!targets.length) return null;
  const all = results.flatMap((r) => r.findings);
  const failed = all.some((f) => f.level === "error");
  return (
    <div className={cx("rounded-xl border px-4 py-3", failed ? "border-bad/40" : "border-line")}>
      <div className="flex items-center gap-2 text-[12.5px] font-medium">
        <IconShield size={14} className={failed ? "text-bad" : "text-ok"} />
        Sanity & Sandbox Check
        <span className="font-normal text-faint">
          {running ? "· running in the sandbox…" : failed ? "· fix the problems to publish" : all.some((f) => f.level === "warn") ? "· passed, with things worth fixing" : "· passed"}
        </span>
      </div>
      {!running && (
        <ul className="mt-2 grid gap-1.5">
          {results.map((r) =>
            r.findings.map((f, i) => (
              <li key={`${r.label}-${i}`} className="flex items-start gap-2 text-[12px]">
                {f.level === "ok" ? <IconCheck size={13} className="mt-px flex-none text-ok" /> : <IconAlert size={13} className={cx("mt-px flex-none", f.level === "error" ? "text-bad" : "text-warn")} />}
                <span className={f.level === "error" ? "text-bad-fg" : f.level === "warn" ? "text-muted" : "text-faint"}>
                  {results.length > 1 && <span className="font-medium">{r.label}: </span>}
                  {f.text}
                </span>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
