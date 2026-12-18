import {
  DEFAULT_LIBRARY_AGENT_PROFILES,
  LIBRARY_AGENT_DOMAINS,
  LibraryAgentDomainSchema,
  LibraryAgentSettingsInputSchema,
  LibraryAgentSettingsSchema,
  type LibraryAgentDomain,
  type LibraryAgentProfile,
  type LibraryAgentSettings,
  type LibraryAgentSettingsInput
} from "@deepwrite/contracts";
import { AgentConfigStoreBase } from "./agent-config-store-base";
import { localizeAgentSystemPrompt } from "./builtin-agent-prompts";

type LibraryInputAgent = LibraryAgentSettingsInput["agents"][number];

function defaultProfile(domain: LibraryAgentDomain): LibraryAgentProfile {
  const profile = DEFAULT_LIBRARY_AGENT_PROFILES.find(
    (candidate) => candidate.domain === domain
  );
  if (!profile) {
    throw new Error(`Missing builtin library agent profile: ${domain}`);
  }
  return { ...profile };
}

function toInputAgent({
  domain,
  systemPrompt
}: LibraryInputAgent): LibraryInputAgent {
  return { domain, systemPrompt };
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
        agents: DEFAULT_LIBRARY_AGENT_PROFILES.map(toInputAgent)
      }),
      defaultInputAgent: (domain) => toInputAgent(defaultProfile(domain)),
      defaultPublicProfile: defaultProfile,
      cloneInputAgent: toInputAgent,
      clonePublicProfile: (profile) => ({ ...profile }),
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
          agents: LIBRARY_AGENT_DOMAINS.map((domain) => ({
            ...defaultProfile(domain),
            systemPrompt: localizeAgentSystemPrompt(
              domain,
              byDomain.get(domain)?.systemPrompt
            )
          }))
        });
      }
    });
  }
}
