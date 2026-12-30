import {
  supportsDwPresetMembers,
  type AcademicAgentProfile,
  type AgentTeamRunMode,
  type LongAgentProfile,
  type MysteryAgentProfile,
  type PromptLocale,
  type ScriptWorkspaceAgentProfile,
  type ShortWorkspaceAgentProfile,
  type WeMediaAgentProfile
} from "@deepwrite/contracts";
import { selectTeamForRun } from "../agent-team-run-mode";
import type { AgentTeamConfigStore } from "../agent-team-config-store";
import type { GeneralSettingsStore } from "../general-settings-store";

export interface ExternalAgentTeamContext {
  requireAgentTeamConfigStore: () => AgentTeamConfigStore;
  requireGeneralSettingsStore?: (() => GeneralSettingsStore) | undefined;
}

/** Only the main profile goes into the host's instructions. Member prompts stay separate. */
export async function resolveExternalAgentTeam<
  T extends
    | ShortWorkspaceAgentProfile
    | ScriptWorkspaceAgentProfile
    | WeMediaAgentProfile
    | AcademicAgentProfile
    | MysteryAgentProfile
    | LongAgentProfile
>(
  ctx: ExternalAgentTeamContext,
  mode: AgentTeamRunMode | undefined,
  profile: T,
  bookId: string,
  locale: PromptLocale
) {
  if (mode !== "team") return { profile, members: undefined };
  const roster = await ctx
    .requireAgentTeamConfigStore()
    .resolve(profile.id, profile.id, bookId);
  const dwPresetEnabled =
    supportsDwPresetMembers(profile.id) &&
    (await ctx.requireGeneralSettingsStore?.().list())?.settings
      .experimentalDwPreset === true;
  const { members, teamUsagePrompt } = selectTeamForRun(
    roster,
    dwPresetEnabled,
    locale
  );
  return {
    profile: teamUsagePrompt
      ? {
          ...profile,
          systemPrompt: `${profile.systemPrompt}\n\n${teamUsagePrompt}`
        }
      : profile,
    members
  };
}
