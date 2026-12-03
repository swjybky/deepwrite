import type {
  AgentTeamBookBindingInput,
  AgentTeamCatalogSnapshot,
  AgentTeamPackageExportResult,
  AgentTeamPackageInstallResult,
  AgentTeamProfileCreateInput,
  AgentTeamProfileRenameInput,
  AgentTeamProfileSaveInput,
  AgentTeamProfileSetEnabledInput,
  AgentTeamProfileTargetInput,
  BuiltinSubagentSettings
} from "@deepwrite/contracts";
import { callCommand } from "./command";

export function listAgentTeams(): Promise<AgentTeamCatalogSnapshot> {
  return callCommand<AgentTeamCatalogSnapshot>(
    "agentTeams.list",
    {},
    undefined,
    "cmd_agent_teams_list"
  );
}

export const createAgentTeam = (
  input: AgentTeamProfileCreateInput
): Promise<AgentTeamCatalogSnapshot> =>
  callCommand<AgentTeamCatalogSnapshot>("agentTeams.create", input);

export const renameAgentTeam = (
  input: AgentTeamProfileRenameInput
): Promise<AgentTeamCatalogSnapshot> =>
  callCommand<AgentTeamCatalogSnapshot>("agentTeams.rename", input);

export const deleteAgentTeam = (
  input: AgentTeamProfileTargetInput
): Promise<AgentTeamCatalogSnapshot> =>
  callCommand<AgentTeamCatalogSnapshot>("agentTeams.delete", input);

export const duplicateAgentTeam = (
  input: AgentTeamProfileTargetInput
): Promise<AgentTeamCatalogSnapshot> =>
  callCommand<AgentTeamCatalogSnapshot>("agentTeams.duplicate", input);

export const setAgentTeamEnabled = (
  input: AgentTeamProfileSetEnabledInput
): Promise<AgentTeamCatalogSnapshot> =>
  callCommand<AgentTeamCatalogSnapshot>("agentTeams.setEnabled", input);

export const setAgentTeamBookBinding = (
  input: AgentTeamBookBindingInput
): Promise<AgentTeamCatalogSnapshot> =>
  callCommand<AgentTeamCatalogSnapshot>("agentTeams.setBookBinding", input);

export const saveAgentTeams = (
  input: AgentTeamProfileSaveInput
): Promise<AgentTeamCatalogSnapshot> =>
  callCommand<AgentTeamCatalogSnapshot>("agentTeams.save", input);

export function downloadAgentTeam(
  input: AgentTeamProfileTargetInput
): Promise<AgentTeamPackageExportResult> {
  return callCommand<AgentTeamPackageExportResult>(
    "agentTeams.exportPackage",
    input,
    undefined,
    "cmd_agent_teams_export_package"
  );
}

export function installAgentTeam(): Promise<AgentTeamPackageInstallResult> {
  return callCommand<AgentTeamPackageInstallResult>(
    "agentTeams.installPackage",
    {},
    undefined,
    "cmd_agent_teams_install_package"
  );
}

export const saveBuiltinSubagents = (
  input: BuiltinSubagentSettings
): Promise<AgentTeamCatalogSnapshot> =>
  callCommand<AgentTeamCatalogSnapshot>("agentTeams.saveBuiltins", input);
