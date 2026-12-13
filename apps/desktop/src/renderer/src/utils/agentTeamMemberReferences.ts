import type {
  AgentTeamCatalogSnapshot,
  AgentTeamWorkspaceType
} from "@deepwrite/contracts";
import { activeAgentTeams } from "@deepwrite/contracts/renderer";
import type { ComposerReferenceOption } from "../types/conversation";
import { availableTeamRoster } from "./agentTeamModeAvailability";

/** Keep the merged id and label intact for # insertion, including name clashes. */
export function agentTeamMemberReferences(
  catalog: AgentTeamCatalogSnapshot | null,
  workspaceType: AgentTeamWorkspaceType,
  parentAgentId: string,
  bookId?: string,
  dwPresetEnabled = true
): ComposerReferenceOption[] {
  if (!catalog) return [];
  const { members, groups } = availableTeamRoster(
    activeAgentTeams(catalog, workspaceType, bookId),
    parentAgentId,
    dwPresetEnabled
  );
  const byId = new Map(members.map((member) => [member.id, member]));
  const references: ComposerReferenceOption[] = [];
  for (const { teamName, memberIds } of groups) {
    for (const id of memberIds) {
      const member = byId.get(id);
      if (!member) continue;
      references.push({
        id,
        label: member.name,
        detail: member.description.replace(/\s+/gu, " ").trim(),
        teamName
      });
    }
  }
  return references;
}
