import {
  DEFAULT_LONG_AGENT_PROFILES,
  LONG_AGENT_IDS,
  LongAgentIdSchema,
  LongAgentSettingsInputSchema,
  LongAgentSettingsSchema,
  getDefaultLongAgentProfile,
  type LongAgentId,
  type LongAgentProfile,
  type LongAgentReadAccess,
  type LongAgentSettings,
  type LongAgentSettingsInput,
  type LongAgentSettingsInputAgent
} from "@deepwrite/contracts";
import { isRecord } from "@deepwrite/shared";
import {
  AgentConfigStoreBase,
  cloneWelcomeShortcuts3
} from "./agent-config-store-base";
import { localizeAgentSystemPrompt } from "./builtin-agent-prompts";

/**
 * Version 3 installs the unified English long-agent prompt for every upgraded
 * user. Older payloads are intentionally replaced with the builtin defaults;
 * settings saved after the upgrade continue to be honoured normally.
 */
export const LONG_AGENT_SETTINGS_DISK_VERSION = 3 as const;

function cloneReadAccess(access: LongAgentReadAccess): LongAgentReadAccess {
  return {
    workspaceRoots: [...access.workspaceRoots],
    materialKinds: [...access.materialKinds],
    skillKinds: [...access.skillKinds]
  };
}

function toInputAgent(
  agent: Pick<
    LongAgentSettingsInputAgent,
    "id" | "systemPrompt" | "welcomeShortcuts" | "readAccess"
  >
): LongAgentSettingsInputAgent {
  return {
    id: agent.id,
    systemPrompt: agent.systemPrompt,
    welcomeShortcuts: cloneWelcomeShortcuts3(agent.welcomeShortcuts),
    readAccess: cloneReadAccess(agent.readAccess)
  };
}

function cloneProfile(profile: LongAgentProfile): LongAgentProfile {
  return {
    ...profile,
    welcomeShortcuts: cloneWelcomeShortcuts3(profile.welcomeShortcuts),
    readAccess: cloneReadAccess(profile.readAccess),
    writeAccess: {
      workspaceRoots: [...profile.writeAccess.workspaceRoots],
      capabilities: [...profile.writeAccess.capabilities]
    }
  };
}

function normalizeReadAccess(
  settings: Record<string, unknown>
): Record<string, unknown> {
  if (!Array.isArray(settings.agents)) return settings;
  return {
    ...settings,
    agents: settings.agents.map((agent) => {
      if (!isRecord(agent)) return agent;
      const parsedId = LongAgentIdSchema.safeParse(agent.id);
      if (!parsedId.success) return agent;
      const builtin = getDefaultLongAgentProfile(parsedId.data).readAccess;
      const readAccess = isRecord(agent.readAccess) ? agent.readAccess : {};
      return {
        ...agent,
        readAccess: {
          workspaceRoots: [...builtin.workspaceRoots],
          materialKinds: Array.isArray(readAccess.materialKinds)
            ? readAccess.materialKinds
            : [...builtin.materialKinds],
          skillKinds: Array.isArray(readAccess.skillKinds)
            ? readAccess.skillKinds
            : [...builtin.skillKinds]
        }
      };
    })
  };
}

export class LongAgentConfigStore extends AgentConfigStoreBase<
  LongAgentId,
  LongAgentSettingsInputAgent,
  LongAgentSettingsInput,
  LongAgentProfile,
  LongAgentSettings
> {
  constructor(userDataPath: string) {
    super(userDataPath, {
      fileName: "long-workspace-agents.json",
      diskVersion: LONG_AGENT_SETTINGS_DISK_VERSION,
      label: "长篇智能体配置",
      keySchema: LongAgentIdSchema,
      inputSchema: LongAgentSettingsInputSchema,
      getInputKey: (agent) => agent.id,
      getPublicKey: (agent) => agent.id,
      defaultsAsInput: () => ({
        workspaceType: "long",
        agents: DEFAULT_LONG_AGENT_PROFILES.map(toInputAgent)
      }),
      defaultInputAgent: (id) => toInputAgent(getDefaultLongAgentProfile(id)),
      defaultPublicProfile: getDefaultLongAgentProfile,
      cloneInputAgent: toInputAgent,
      clonePublicProfile: cloneProfile,
      normalizeDiskRecord: normalizeReadAccess,
      buildInput: (agents) => ({ workspaceType: "long", agents }),
      buildDiskPayload: (input) => ({
        version: LONG_AGENT_SETTINGS_DISK_VERSION,
        workspaceType: "long",
        agents: input.agents.map(toInputAgent)
      }),
      toPublicSettings: (input) => {
        const byId = new Map(input.agents.map((agent) => [agent.id, agent]));
        return LongAgentSettingsSchema.parse({
          workspaceType: "long",
          agents: LONG_AGENT_IDS.map((id) => {
            const builtin = getDefaultLongAgentProfile(id);
            const override = byId.get(id);
            if (!override) {
              return {
                ...builtin,
                systemPrompt: localizeAgentSystemPrompt("long", undefined)
              };
            }
            return {
              ...builtin,
              systemPrompt: localizeAgentSystemPrompt(
                "long",
                override.systemPrompt
              ),
              welcomeShortcuts: cloneWelcomeShortcuts3(
                override.welcomeShortcuts
              ),
              readAccess: {
                workspaceRoots: [...builtin.readAccess.workspaceRoots],
                materialKinds: [...override.readAccess.materialKinds],
                skillKinds: [...override.readAccess.skillKinds]
              },
              writeAccess: {
                workspaceRoots: [...builtin.writeAccess.workspaceRoots],
                capabilities: [...builtin.writeAccess.capabilities]
              }
            };
          })
        });
      }
    });
  }
}
