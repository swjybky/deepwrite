import {
  supportsDwPresetMembers,
  type PresetManagementRuntimeContext,
  type WorkspaceRuntimeContext
} from "@deepwrite/contracts";
import type { AgentTeamConfigStore } from "./agent-team-config-store";
import type { GeneralSettingsStore } from "./general-settings-store";
import { resolveWorkspaceManagementScope } from "./management-scope";

export async function preparePresetManagementRunContext(
  workspace: WorkspaceRuntimeContext | undefined,
  teams: Partial<Pick<AgentTeamConfigStore, "list">> | undefined,
  generalSettings: Partial<Pick<GeneralSettingsStore, "list">> | undefined
): Promise<PresetManagementRuntimeContext | undefined> {
  const scope = resolveWorkspaceManagementScope(workspace);
  if (
    !scope ||
    !supportsDwPresetMembers(scope.bookType) ||
    typeof teams?.list !== "function" ||
    typeof generalSettings?.list !== "function"
  ) {
    return undefined;
  }
  const [{ builtinSubagents }, { settings }] = await Promise.all([
    teams.list(),
    generalSettings.list()
  ]);
  const preset = builtinSubagents.preset;
  return preset?.enabled && settings.experimentalDwPreset === true
    ? { scope, description: preset.description }
    : undefined;
}
