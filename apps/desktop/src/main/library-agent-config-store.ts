import {
  DEFAULT_LIBRARY_AGENT_PROFILES,
  LIBRARY_AGENT_DOMAINS,
  LibraryAgentDomainSchema,
  LibraryAgentSettingsInputSchema,
  LibraryAgentSettingsSchema,
  LibraryAgentSkillSchema,
  type LibraryAgentDomain,
  type LibraryAgentProfile,
  type LibraryAgentReadAccess,
  type LibraryAgentSettings,
  type LibraryAgentSettingsInput,
  type LibraryAgentSkill
} from "@deepwrite/contracts";
import { AgentConfigStoreBase } from "./agent-config-store-base";
import { localizeAgentSystemPrompt } from "./builtin-agent-prompts";

type LibraryInputAgent = LibraryAgentSettingsInput["agents"][number];

function cloneSkill(skill: LibraryAgentSkill): LibraryAgentSkill {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    content: skill.content
  };
}

function cloneReadAccess(
  value: LibraryAgentReadAccess
): LibraryAgentReadAccess {
  return { skills: value.skills.map(cloneSkill) };
}

function cloneProfile(profile: LibraryAgentProfile): LibraryAgentProfile {
  return { ...profile, readAccess: cloneReadAccess(profile.readAccess) };
}

function defaultProfile(domain: LibraryAgentDomain): LibraryAgentProfile {
  const profile = DEFAULT_LIBRARY_AGENT_PROFILES.find(
    (candidate) => candidate.domain === domain
  );
  if (!profile) {
    throw new Error(`Missing builtin library agent profile: ${domain}`);
  }
  return cloneProfile(profile);
}

function toInputAgent(agent: LibraryInputAgent): LibraryInputAgent {
  return {
    domain: agent.domain,
    systemPrompt: agent.systemPrompt,
    readAccess: cloneReadAccess(agent.readAccess)
  };
}

function sameSkillAccess(
  left: LibraryAgentReadAccess,
  right: LibraryAgentReadAccess
): boolean {
  if (left.skills.length !== right.skills.length) return false;
  return left.skills.every((skill, index) => {
    const other = right.skills[index];
    return (
      other !== undefined &&
      skill.id === other.id &&
      skill.name === other.name &&
      skill.description === other.description &&
      skill.content === other.content
    );
  });
}

function normalizeLegacyReadAccess(
  raw: unknown,
  domain: LibraryAgentDomain
): LibraryAgentReadAccess {
  if (raw && typeof raw === "object") {
    const record = raw as Record<string, unknown>;
    if (Array.isArray(record.skills)) {
      const parsed = LibraryAgentSkillSchema.array().safeParse(record.skills);
      if (parsed.success && parsed.data.length > 0) {
        return { skills: parsed.data.map(cloneSkill) };
      }
    }
  }
  return cloneReadAccess(defaultProfile(domain).readAccess);
}

export class LibraryAgentConfigStore extends AgentConfigStoreBase<
  LibraryAgentDomain,
  LibraryInputAgent,
  LibraryAgentSettingsInput,
  LibraryAgentProfile,
  LibraryAgentSettings
> {
  constructor(userDataPath: string) {
    super(userDataPath, {
      fileName: "library-agents.json",
      diskVersion: 1,
      label: "资料库智能体配置",
      strictDiskParse: false,
      missingResetBehavior: "push",
      keySchema: LibraryAgentDomainSchema,
      inputSchema: LibraryAgentSettingsInputSchema,
      getInputKey: (agent) => agent.domain,
      getPublicKey: (agent) => agent.domain,
      defaultsAsInput: () => ({
        agents: DEFAULT_LIBRARY_AGENT_PROFILES.map((profile) =>
          toInputAgent({
            domain: profile.domain,
            systemPrompt: profile.systemPrompt,
            readAccess: profile.readAccess
          })
        )
      }),
      defaultInputAgent: (domain) => {
        const builtin = defaultProfile(domain);
        return toInputAgent({
          domain: builtin.domain,
          systemPrompt: builtin.systemPrompt,
          readAccess: builtin.readAccess
        });
      },
      defaultPublicProfile: defaultProfile,
      cloneInputAgent: toInputAgent,
      clonePublicProfile: cloneProfile,
      normalizeDiskRecord: (rawSettings) => ({
        agents: Array.isArray(rawSettings.agents)
          ? rawSettings.agents.map((agent) => {
              if (!agent || typeof agent !== "object") return agent;
              const record = agent as Record<string, unknown>;
              const domain =
                record.domain === "material" || record.domain === "skill"
                  ? record.domain
                  : undefined;
              return domain
                ? {
                    ...record,
                    readAccess: normalizeLegacyReadAccess(
                      record.readAccess,
                      domain
                    )
                  }
                : agent;
            })
          : rawSettings.agents
      }),
      buildInput: (agents) => ({ agents }),
      buildDiskPayload: (input) => ({
        version: 1,
        agents: input.agents.map(toInputAgent)
      }),
      toPublicSettings: (input) => {
        const byDomain = new Map(
          input.agents.map((profile) => [profile.domain, profile])
        );
        return LibraryAgentSettingsSchema.parse({
          agents: LIBRARY_AGENT_DOMAINS.map((domain) => {
            const builtin = defaultProfile(domain);
            const override = byDomain.get(domain);
            const systemPrompt = localizeAgentSystemPrompt(
              domain,
              override?.systemPrompt
            );
            if (!override) return { ...builtin, systemPrompt };
            return {
              ...builtin,
              systemPrompt,
              ...(!sameSkillAccess(override.readAccess, builtin.readAccess)
                ? { readAccess: cloneReadAccess(override.readAccess) }
                : {})
            };
          })
        });
      }
    });
  }
}
