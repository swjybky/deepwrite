import type {
  ExtrasAgentApi,
  ExtrasAgentId,
  ExtrasAgentSettings,
  ExtrasAgentSettingsOf,
  SessionPromptAcceptedPayload
} from "@deepwrite/contracts";
import { callCommand } from "./command";

function settingsOf<A extends ExtrasAgentId>(
  agentId: A,
  settings: ExtrasAgentSettings
): ExtrasAgentSettingsOf<A> {
  if (
    !settings ||
    typeof settings !== "object" ||
    settings.agentId !== agentId
  ) {
    throw new Error("Extras agent settings do not match the request.");
  }
  return settings as ExtrasAgentSettingsOf<A>;
}

export const extrasAgentApi: ExtrasAgentApi = {
  async run(request) {
    const accepted = await callCommand<SessionPromptAcceptedPayload>(
      "extrasAgent.run",
      request,
      { sessionId: request.sessionId },
      "cmd_extras_agent_run"
    );
    if (accepted.sessionId !== request.sessionId) {
      throw new Error(
        "Agent acceptance sessionId does not match the extras agent run."
      );
    }
    return accepted;
  },
  profiles: {
    async list(agentId) {
      return settingsOf(
        agentId,
        await callCommand<ExtrasAgentSettings>(
          "extrasAgentConfig.list",
          { agentId },
          undefined,
          "cmd_extras_agent_profiles_list"
        )
      );
    },
    async save(input) {
      return settingsOf(
        input.agentId,
        await callCommand<ExtrasAgentSettings>(
          "extrasAgentConfig.save",
          input,
          undefined,
          "cmd_extras_agent_profiles_save"
        )
      );
    },
    async reset(agentId, profileId, previewOnly) {
      return settingsOf(
        agentId,
        await callCommand<ExtrasAgentSettings>(
          "extrasAgentConfig.reset",
          { agentId, profileId, previewOnly },
          undefined,
          "cmd_extras_agent_profiles_reset"
        )
      );
    }
  }
};
