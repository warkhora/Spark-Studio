/* The Ghosthand button in every message box: first click on, second click off (and stopped). */

import { ghostSupported, ghostWhyNot, useGhost } from "@/state/ghost";
import { toggleGhosthand } from "@/state/ghostControl";
import { useStore } from "@/state/store";
import { IconGhosthand } from "./icons";
import { cx } from "./primitives";

export function GhosthandToggle({ sid, className }: { sid?: string; className?: string }) {
  const activeId = useStore((s) => s.activeId);
  const id = sid ?? activeId;
  const on = useGhost((s) => s.armed === id);
  const status = useGhost((s) => (s.armed === id ? s.status : "ready"));
  const listening = useGhost((s) => s.armed === id && s.listening);
  const hotkey = useStore((s) => s.settings.ghosthand.hotkey);
  const voice = useStore((s) => s.settings.ghosthand.voice);
  const title = !ghostSupported
    ? `Ghosthand: ${ghostWhyNot}`
    : on
      ? `Ghosthand is on: Spark uses your mouse and keyboard here. Click to turn it off and stop it. Esc Esc stops it anywhere${voice ? `; ${hotkey} to speak` : ""}.`
      : "Ghosthand: let Spark use your mouse and keyboard to do this task in your apps";
  return (
    <button
      type="button"
      onClick={() => (ghostSupported ? toggleGhosthand(id) : useStore.getState().toast(ghostWhyNot, "info"))}
      aria-pressed={on}
      aria-label={on ? "Turn Ghosthand off" : "Turn Ghosthand on"}
      title={title}
      data-on={on}
      data-status={status}
      data-listening={listening}
      className={cx("ghost-toggle grid size-8 flex-none place-items-center rounded-lg transition-colors duration-200", on ? "text-fg" : "text-faint hover:bg-hover hover:text-fg", !ghostSupported && "opacity-60", className)}
    >
      <IconGhosthand size={17} />
    </button>
  );
}
