import type {
  TeamManagementRuntimeContext,
  WorkspaceRuntimeContext
} from "@deepwrite/contracts";
import type { AgentTeamConfigStore } from "./agent-team-config-store";
import { resolveWorkspaceManagementScope } from "./management-scope";

export async function prepareTeamManagementRunContext(
  workspace: WorkspaceRuntimeContext | undefined,
  teams: Pick<AgentTeamConfigStore, "list">
): Promise<TeamManagementRuntimeContext | undefined> {
  const scope = resolveWorkspaceManagementScope(workspace);
  if (!scope) return undefined;
  const { team } = (await teams.list()).builtinSubagents;
  return team.enabled ? { scope, description: team.description } : undefined;
}
