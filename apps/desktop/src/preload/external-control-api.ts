import type {
  ExternalControlOverview,
  ExternalControlPreloadApi
} from "@deepwrite/contracts";
import { callCommand, callVoidCommand } from "./command";

function settingsCommand(
  type:
    | "externalControl.overview"
    | "externalControl.revokeClient"
    | "externalControl.restoreTrash"
    | "externalControl.emptyTrash"
    | "externalControl.installSkill"
    | "externalControl.rotateHttpToken",
  payload: Record<string, string>
): Promise<ExternalControlOverview> {
  return callCommand<ExternalControlOverview>(
    type,
    payload,
    undefined,
    "cmd_external_settings"
  );
}

export const externalControl: ExternalControlPreloadApi = {
  relaySettings: (intent) => callCommand("externalRelay.settings", intent),
  officialMcp: (intent) => callCommand("officialMcp.settings", intent),
  officialMcpToken: () => callCommand("officialMcp.clientToken", {}),
  respond: (response) =>
    callVoidCommand(
      "externalControl.window_response",
      response,
      undefined,
      "cmd_external_window_response"
    ),
  overview: () => settingsCommand("externalControl.overview", {}),
  revokeClient: (name) =>
    settingsCommand("externalControl.revokeClient", { name }),
  restoreTrash: (trashId) =>
    settingsCommand("externalControl.restoreTrash", { trashId }),
  emptyTrash: () => settingsCommand("externalControl.emptyTrash", {}),
  installSkill: (targetId) =>
    settingsCommand("externalControl.installSkill", { targetId }),
  rotateHttpToken: () => settingsCommand("externalControl.rotateHttpToken", {})
};
