import { createScopedTranslator } from "../i18n";
import {
  activeAgentTeamRoster,
  activeAgentTeams,
  type ActiveAgentTeams
} from "@deepwrite/contracts/renderer";
import type {
  AgentTeamCatalogSnapshot,
  AgentTeamWorkspaceType
} from "@deepwrite/contracts";

const t = createScopedTranslator("workspace.agentTeamModeAvailability");

export interface AgentTeamModeAvailabilityInput {
  catalog: AgentTeamCatalogSnapshot | null;
  workspaceType: AgentTeamWorkspaceType;
  parentAgentId: string;
  bookId?: string | undefined;
  dwPresetEnabled?: boolean;
  loaded: boolean;
  loading: boolean;
  loadError: string | null;
}

export interface AgentTeamModeAvailability {
  available: boolean;
  description: string;
}

/** Filter after merging so names still match the identities used for delegation. */
export function availableTeamRoster(
  active: ActiveAgentTeams,
  parentAgentId: string,
  dwPresetEnabled = true
) {
  const { members, groups } = activeAgentTeamRoster(active, parentAgentId);
  const available = dwPresetEnabled
    ? members
    : members.filter((member) => !member.dwPreset);
  return { members: available, groups };
}

export function resolveAgentTeamModeAvailability(
  input: AgentTeamModeAvailabilityInput
): AgentTeamModeAvailability {
  if (input.loading) {
    return {
      available: false,
      description: t("loadingAgentTeamConfiguration")
    };
  }
  if (input.loadError) {
    return {
      available: false,
      description: t("failedToLoadAgentTeamsRetryFromTheAgent")
    };
  }
  if (!input.loaded || !input.catalog) {
    return {
      available: false,
      description: t("agentTeamConfigurationHasNotLoadedYet")
    };
  }
  const active = activeAgentTeams(
    input.catalog,
    input.workspaceType,
    input.bookId
  );
  const bound = active.source === "bound";
  if (
    availableTeamRoster(active, input.parentAgentId, input.dwPresetEnabled)
      .members.length === 0
  ) {
    return {
      available: false,
      description: bound
        ? t("theTeamsBoundToThisBookHaveNoAvailableMembers")
        : t("thisAgentHasNoEnabledTeamWithAvailableMembers")
    };
  }
  if (bound) {
    return {
      available: true,
      description: t("useTheTeamsBoundToThisBook", {
        names: active.teams.map((team) => team.name).join("、")
      })
    };
  }
  return {
    available: true,
    description: t("allowThisMainAgentToCallSubagentsInEnabled")
  };
}
