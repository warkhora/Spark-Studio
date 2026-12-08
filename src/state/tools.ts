/* The tool groups a conversation can load, for the composer's Tools menu. */

import { BROWSER_TOOLS, groupsFor, SANDBOX_TOOLS, type ToolGroup } from "@/core/agent/toolGroups";
import { buildConnectorTools, type ConnectorTool } from "@/core/connectors/registry";
import type { BridgeStatus } from "@/core/connectors/types";
import { isDesktop } from "@/core/platform";
import type { Session } from "@/core/types";
import type { Settings } from "./store";

/** the sandbox's tools only exist while an agent runs; their names are enough here */
const named = (name: string): ConnectorTool => ({ source: "spark", capability: null, spec: { name, description: "", parameters: {} }, summary: () => name, run: async () => ({ content: "" }) });

export function groupsOf(session: Pick<Session, "mode" | "buddy">, settings: Settings, bridge: BridgeStatus): ToolGroup[] {
  const { mode, buddy } = session;
  const connectors = buildConnectorTools({ connectors: settings.connectors, bridge, mode });
  return groupsFor({
    mode,
    web: settings.webSearch && settings.searchMode === "spark" && (!buddy || buddy.connectors.web),
    planning: !!buddy,
    connectors: isDesktop ? [...connectors, ...(settings.webSearch && (!buddy || buddy.connectors.web) ? BROWSER_TOOLS : []).map(named), ...(mode !== "chat" ? SANDBOX_TOOLS : []).map(named)] : connectors,
  });
}
