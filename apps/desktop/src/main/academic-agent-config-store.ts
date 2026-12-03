import {
  ACADEMIC_AGENT_IDS,
  AcademicAgentIdSchema,
  AcademicAgentSettingsInputSchema,
  AcademicAgentSettingsSchema,
  DEFAULT_ACADEMIC_AGENT_PROFILES,
  getDefaultAcademicAgentProfile,
  type AcademicAgentId,
  type AcademicAgentProfile,
  type AcademicAgentSettings,
  type AcademicAgentSettingsInput,
  type AcademicAgentSettingsInputAgent
} from "@deepwrite/contracts";
import {
  AgentConfigStoreBase,
  cloneWelcomeShortcuts3
} from "./agent-config-store-base";
import { localizeAgentSystemPrompt } from "./builtin-agent-prompts";

export const ACADEMIC_AGENT_SETTINGS_DISK_VERSION = 1 as const;

function customModelOverride(
  agent: Pick<
    AcademicAgentSettingsInputAgent,
    "modelMode" | "modelId" | "thinkingLevel" | "temperature"
  >
): Partial<AcademicAgentSettingsInputAgent> {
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
  agent: AcademicAgentSettingsInputAgent
): AcademicAgentSettingsInputAgent {
  return {
    id: agent.id,
    systemPrompt: agent.systemPrompt,
    welcomeShortcuts: cloneWelcomeShortcuts3(agent.welcomeShortcuts),
    modelMode: agent.modelMode ?? "inherit",
    ...customModelOverride(agent)
  };
}

function defaultInputAgent(
  id: AcademicAgentId
): AcademicAgentSettingsInputAgent {
  const builtin = getDefaultAcademicAgentProfile(id);
  return {
    id: builtin.id,
    systemPrompt: builtin.systemPrompt,
    welcomeShortcuts: cloneWelcomeShortcuts3(builtin.welcomeShortcuts),
    modelMode: "inherit"
  };
}

export class AcademicAgentConfigStore extends AgentConfigStoreBase<
  AcademicAgentId,
  AcademicAgentSettingsInputAgent,
  AcademicAgentSettingsInput,
  AcademicAgentProfile,
  AcademicAgentSettings
> {
  constructor(userDataPath: string) {
    super(userDataPath, {
      fileName: "academic-workspace-agents.json",
      diskVersion: ACADEMIC_AGENT_SETTINGS_DISK_VERSION,
      label: "学术智能体配置",
      keySchema: AcademicAgentIdSchema,
      inputSchema: AcademicAgentSettingsInputSchema,
      getInputKey: (agent) => agent.id,
      getPublicKey: (agent) => agent.id,
      defaultsAsInput: () => ({
        workspaceType: "academic",
        agents: DEFAULT_ACADEMIC_AGENT_PROFILES.map((profile) => ({
          id: profile.id,
          systemPrompt: profile.systemPrompt,
          welcomeShortcuts: cloneWelcomeShortcuts3(profile.welcomeShortcuts),
          modelMode: profile.modelMode ?? "inherit"
        }))
      }),
      defaultInputAgent,
      defaultPublicProfile: getDefaultAcademicAgentProfile,
      cloneInputAgent,
      clonePublicProfile: (profile) => ({
        ...profile,
        welcomeShortcuts: cloneWelcomeShortcuts3(profile.welcomeShortcuts)
      }),
      buildInput: (agents) => ({ workspaceType: "academic", agents }),
      buildDiskPayload: (input) => ({
        version: ACADEMIC_AGENT_SETTINGS_DISK_VERSION,
        workspaceType: "academic",
        agents: input.agents.map(cloneInputAgent)
      }),
      toPublicSettings: (input) => {
        const byId = new Map(input.agents.map((agent) => [agent.id, agent]));
        return AcademicAgentSettingsSchema.parse({
          workspaceType: "academic",
          agents: ACADEMIC_AGENT_IDS.map((id) => {
            const builtin = getDefaultAcademicAgentProfile(id);
            const override = byId.get(id);
            if (!override) {
              return {
                ...builtin,
                systemPrompt: localizeAgentSystemPrompt("academic", undefined)
              };
            }
            return {
              ...builtin,
              systemPrompt: localizeAgentSystemPrompt(
                "academic",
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
    rawAgentId: AcademicAgentId = "academic"
  ): Promise<AcademicAgentProfile> {
    return super.resolve(rawAgentId);
  }
}
