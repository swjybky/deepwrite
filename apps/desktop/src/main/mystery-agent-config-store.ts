import {
  DEFAULT_MYSTERY_AGENT_PROFILES,
  MYSTERY_AGENT_IDS,
  MysteryAgentIdSchema,
  MysteryAgentSettingsInputSchema,
  MysteryAgentSettingsSchema,
  getDefaultMysteryAgentProfile,
  type MysteryAgentId,
  type MysteryAgentProfile,
  type MysteryAgentSettings,
  type MysteryAgentSettingsInput,
  type MysteryAgentSettingsInputAgent
} from "@deepwrite/contracts";
import {
  AgentConfigStoreBase,
  cloneWelcomeShortcuts3
} from "./agent-config-store-base";
import { localizeAgentSystemPrompt } from "./builtin-agent-prompts";

export const MYSTERY_AGENT_SETTINGS_DISK_VERSION = 1 as const;

function toInputAgent(
  agent: Pick<
    MysteryAgentSettingsInputAgent,
    "id" | "systemPrompt" | "welcomeShortcuts"
  >
): MysteryAgentSettingsInputAgent {
  return {
    id: agent.id,
    systemPrompt: agent.systemPrompt,
    welcomeShortcuts: cloneWelcomeShortcuts3(agent.welcomeShortcuts)
  };
}

export class MysteryAgentConfigStore extends AgentConfigStoreBase<
  MysteryAgentId,
  MysteryAgentSettingsInputAgent,
  MysteryAgentSettingsInput,
  MysteryAgentProfile,
  MysteryAgentSettings
> {
  constructor(userDataPath: string) {
    super(userDataPath, {
      fileName: "mystery-agents.json",
      diskVersion: MYSTERY_AGENT_SETTINGS_DISK_VERSION,
      label: "剧本杀智能体配置",
      keySchema: MysteryAgentIdSchema,
      inputSchema: MysteryAgentSettingsInputSchema,
      getInputKey: (agent) => agent.id,
      getPublicKey: (agent) => agent.id,
      defaultsAsInput: () => ({
        workspaceType: "mystery",
        agents: DEFAULT_MYSTERY_AGENT_PROFILES.map(toInputAgent)
      }),
      defaultInputAgent: (id) =>
        toInputAgent(getDefaultMysteryAgentProfile(id)),
      defaultPublicProfile: getDefaultMysteryAgentProfile,
      cloneInputAgent: toInputAgent,
      clonePublicProfile: (profile) => ({
        ...profile,
        welcomeShortcuts: cloneWelcomeShortcuts3(profile.welcomeShortcuts)
      }),
      buildInput: (agents) => ({ workspaceType: "mystery", agents }),
      buildDiskPayload: (input) => ({
        version: MYSTERY_AGENT_SETTINGS_DISK_VERSION,
        workspaceType: "mystery",
        agents: input.agents.map(toInputAgent)
      }),
      toPublicSettings: (input) => {
        const byId = new Map(input.agents.map((agent) => [agent.id, agent]));
        return MysteryAgentSettingsSchema.parse({
          workspaceType: "mystery",
          agents: MYSTERY_AGENT_IDS.map((id) => {
            const builtin = getDefaultMysteryAgentProfile(id);
            const override = byId.get(id);
            if (!override) {
              return {
                ...builtin,
                systemPrompt: localizeAgentSystemPrompt("mystery", undefined)
              };
            }
            return {
              ...builtin,
              systemPrompt: localizeAgentSystemPrompt(
                "mystery",
                override.systemPrompt
              ),
              welcomeShortcuts: cloneWelcomeShortcuts3(
                override.welcomeShortcuts
              )
            };
          })
        });
      }
    });
  }

  override resolve(
    rawAgentId: MysteryAgentId = "mystery"
  ): Promise<MysteryAgentProfile> {
    return super.resolve(rawAgentId);
  }
}
