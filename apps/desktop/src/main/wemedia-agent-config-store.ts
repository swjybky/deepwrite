import {
  WEMEDIA_AGENT_IDS,
  WeMediaAgentIdSchema,
  WeMediaAgentSettingsInputSchema,
  WeMediaAgentSettingsSchema,
  DEFAULT_WEMEDIA_AGENT_PROFILES,
  getDefaultWeMediaAgentProfile,
  type WeMediaAgentId,
  type WeMediaAgentProfile,
  type WeMediaAgentSettings,
  type WeMediaAgentSettingsInput,
  type WeMediaAgentSettingsInputAgent
} from "@deepwrite/contracts";
import {
  AgentConfigStoreBase,
  cloneWelcomeShortcuts3
} from "./agent-config-store-base";
import { localizeAgentSystemPrompt } from "./builtin-agent-prompts";

export const WEMEDIA_AGENT_SETTINGS_DISK_VERSION = 1 as const;

function customModelOverride(
  agent: Pick<
    WeMediaAgentSettingsInputAgent,
    "modelMode" | "modelId" | "thinkingLevel" | "temperature"
  >
): Partial<WeMediaAgentSettingsInputAgent> {
  if (agent.modelMode !== "custom" || !agent.modelId) return {};
  return {
    modelId: agent.modelId,
    ...(agent.thinkingLevel !== undefined
      ? { thinkingLevel: agent.thinkingLevel }
      : {}),
    ...(agent.thinkingLevel === "off" && agent.temperature !== undefined
      ? { temperature: agent.temperature }
      : {})
  };
}

function cloneInputAgent(
  agent: WeMediaAgentSettingsInputAgent
): WeMediaAgentSettingsInputAgent {
  return {
    id: agent.id,
    systemPrompt: agent.systemPrompt,
    welcomeShortcuts: cloneWelcomeShortcuts3(agent.welcomeShortcuts),
    modelMode: agent.modelMode ?? "inherit",
    ...customModelOverride(agent)
  };
}

function defaultInputAgent(id: WeMediaAgentId): WeMediaAgentSettingsInputAgent {
  const builtin = getDefaultWeMediaAgentProfile(id);
  return {
    id: builtin.id,
    systemPrompt: builtin.systemPrompt,
    welcomeShortcuts: cloneWelcomeShortcuts3(builtin.welcomeShortcuts),
    modelMode: "inherit"
  };
}

export class WeMediaAgentConfigStore extends AgentConfigStoreBase<
  WeMediaAgentId,
  WeMediaAgentSettingsInputAgent,
  WeMediaAgentSettingsInput,
  WeMediaAgentProfile,
  WeMediaAgentSettings
> {
  constructor(userDataPath: string) {
    super(userDataPath, {
      fileName: "wemedia-workspace-agents.json",
      diskVersion: WEMEDIA_AGENT_SETTINGS_DISK_VERSION,
      label: "自媒体智能体配置",
      keySchema: WeMediaAgentIdSchema,
      inputSchema: WeMediaAgentSettingsInputSchema,
      getInputKey: (agent) => agent.id,
      getPublicKey: (agent) => agent.id,
      defaultsAsInput: () => ({
        workspaceType: "wemedia",
        agents: DEFAULT_WEMEDIA_AGENT_PROFILES.map((profile) => ({
          id: profile.id,
          systemPrompt: profile.systemPrompt,
          welcomeShortcuts: cloneWelcomeShortcuts3(profile.welcomeShortcuts),
          modelMode: profile.modelMode ?? "inherit"
        }))
      }),
      defaultInputAgent,
      defaultPublicProfile: getDefaultWeMediaAgentProfile,
      cloneInputAgent,
      clonePublicProfile: (profile) => ({
        ...profile,
        welcomeShortcuts: cloneWelcomeShortcuts3(profile.welcomeShortcuts)
      }),
      buildInput: (agents) => ({ workspaceType: "wemedia", agents }),
      buildDiskPayload: (input) => ({
        version: WEMEDIA_AGENT_SETTINGS_DISK_VERSION,
        workspaceType: "wemedia",
        agents: input.agents.map(cloneInputAgent)
      }),
      toPublicSettings: (input) => {
        const byId = new Map(input.agents.map((agent) => [agent.id, agent]));
        return WeMediaAgentSettingsSchema.parse({
          workspaceType: "wemedia",
          agents: WEMEDIA_AGENT_IDS.map((id) => {
            const builtin = getDefaultWeMediaAgentProfile(id);
            const override = byId.get(id);
            if (!override) {
              return {
                ...builtin,
                systemPrompt: localizeAgentSystemPrompt("wemedia", undefined)
              };
            }
            return {
              ...builtin,
              systemPrompt: localizeAgentSystemPrompt(
                "wemedia",
                override.systemPrompt
              ),
              welcomeShortcuts: cloneWelcomeShortcuts3(
                override.welcomeShortcuts
              ),
              modelMode: override.modelMode ?? "inherit",
              ...customModelOverride(override)
            };
          })
        });
      }
    });
  }

  override resolve(
    rawAgentId: WeMediaAgentId = "wemedia"
  ): Promise<WeMediaAgentProfile> {
    return super.resolve(rawAgentId);
  }
}
