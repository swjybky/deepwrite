import type {
  ShortWorkspaceAgentSettings,
  ShortWorkspaceAgentSettingsInput,
  LibraryAgentSettings,
  LibraryAgentSettingsInput
} from "@deepwrite/contracts";
import { jsonClone } from "@deepwrite/shared";

function cloneBaseline<T>(value: T): T {
  return jsonClone(value);
}

export function editableAgentProfileBaseline<
  T extends { builtin?: boolean | undefined }
>(profiles: readonly T[]): Omit<T, "builtin">[] {
  return cloneBaseline(
    profiles.map(({ builtin: _builtin, ...profile }) => profile)
  );
}

// Each writing type has one lead. Keep the hidden settings and the original
// values for Main's merge, omitting only immutable profile metadata.
export function agentPromptChanges<
  T extends {
    label: string;
    description: string;
    systemPrompt: string;
    workspaceType?: string;
    writeAccess?: unknown;
    builtin?: boolean | undefined;
  }
>(profiles: readonly T[], systemPrompt?: string) {
  const baseAgents = cloneBaseline(
    profiles.map(
      ({
        label: _label,
        description: _description,
        workspaceType: _type,
        writeAccess: _write,
        builtin: _builtin,
        ...agent
      }) => agent
    )
  );
  return {
    baseAgents,
    agents: baseAgents.map((agent, index) =>
      index === 0 && systemPrompt !== undefined
        ? { ...agent, systemPrompt }
        : agent
    )
  };
}

export function shortAgentChanges(
  settings: ShortWorkspaceAgentSettings,
  change: { systemPrompt: string } | { defaultPlotStageIds: string[] }
): ShortWorkspaceAgentSettingsInput {
  return {
    workspaceType: "short",
    baseDefaultPlotStageIds: [...settings.defaultPlotStageIds],
    defaultPlotStageIds: [
      ...("defaultPlotStageIds" in change
        ? change.defaultPlotStageIds
        : settings.defaultPlotStageIds)
    ],
    ...agentPromptChanges(
      settings.agents,
      "systemPrompt" in change ? change.systemPrompt : undefined
    )
  };
}

export function withLibraryAgentBaseline(
  input: LibraryAgentSettingsInput,
  settings: LibraryAgentSettings | null
): LibraryAgentSettingsInput {
  return settings
    ? {
        ...input,
        baseAgents: cloneBaseline(
          settings.agents.map(({ domain, systemPrompt, readAccess }) => ({
            domain,
            systemPrompt,
            readAccess
          }))
        )
      }
    : input;
}
