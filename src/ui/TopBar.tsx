import { useActiveSession, useStore } from "@/state/store";
import { MODES } from "./ComposerControls";
import { IconBot, IconEye, IconPanel, IconPlus, IconRadar } from "./icons";
import { openMission } from "@/state/mission";
import { Button, IconButton } from "./primitives";
import { BridgePill } from "./settings/ConnectorsTab";

/** Slim header: the session title and the side-panel toggles. Mode, model, effort, search and
    folder controls all live inside the prompt composer's toolbar. */
export function TopBar() {
  const session = useActiveSession();
  const panel = useStore((s) => s.panel);
  const openPanel = useStore((s) => s.openPanel);
  const newSession = useStore((s) => s.newSession);
  const mode = MODES.find((m) => m.value === session.mode) ?? MODES[1];
  const bridgeOn = useStore((s) => s.settings.connectors.bridge.enabled);
  const bridge = useStore((s) => s.bridge);
  const setModal = useStore((s) => s.setModal);
  const convert = useStore((s) => s.convertToBuddy);
  const running = useStore((s) => s.running === s.activeId);

  return (
    <header className="main-header flex h-12 flex-none items-center gap-2 border-b border-line px-3">
      <button onClick={() => newSession()} className="md:hidden grid size-8 place-items-center rounded-lg text-muted hover:bg-hover" aria-label="New session">
        <IconPlus size={16} />
      </button>
      <div data-flip className="flex min-w-0 flex-1 items-center gap-2 px-1">
        <mode.icon size={14} className="flex-none text-faint" />
        <h1 className="truncate text-[13.5px] font-medium text-fg">{session.title}</h1>
      </div>

      <div data-flip="right" className="flex flex-none items-center gap-2">
      {session.mode === "cowork" && !session.buddy && (
        <Button
          size="sm"
          onClick={convert}
          disabled={running}
          title="Turn this Cowork thread — its context and files — into a persistent autonomous SparkBuddy"
          className="hidden sm:inline-flex"
        >
          <IconBot size={13} /> Convert to SparkBuddy Agent
        </Button>
      )}
      {bridgeOn && (
        <button onClick={() => setModal("settings", "connectors")} className="hidden sm:block" aria-label="Local Bridge status">
          <BridgePill status={bridge} compact />
        </button>
      )}
      <IconButton onClick={() => openMission()} title="Mission Control (Ctrl+Shift+M)" aria-label="Open Mission Control">
        <IconRadar />
      </IconButton>
      <IconButton active={panel === "preview"} onClick={() => openPanel(panel === "preview" ? null : "preview")} title="Website builder" aria-label="Toggle website builder">
        <IconEye />
      </IconButton>
      <IconButton active={panel === "files" || panel === "artifact"} onClick={() => openPanel(panel ? null : "files")} title="Workspace panel" aria-label="Toggle workspace panel">
        <IconPanel />
      </IconButton>
      </div>
    </header>
  );
}
