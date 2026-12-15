import { WEMEDIA_AGENT_SYSTEM_PROMPTS } from "./agent-prompts";
import {
  BUILTIN_AGENT_METADATA,
  DEFAULT_WEMEDIA_AGENT_WELCOME_SHORTCUTS
} from "./builtin-agent-metadata";
import type {
  WeMediaAgentId,
  WeMediaAgentProfile
} from "./wemedia-agent-settings";

export const DEFAULT_WEMEDIA_AGENT_PROFILES: readonly WeMediaAgentProfile[] = [
  {
    workspaceType: "wemedia",
    id: "wemedia",
    label: BUILTIN_AGENT_METADATA.wemedia.label,
    description: BUILTIN_AGENT_METADATA.wemedia.description,
    systemPrompt: WEMEDIA_AGENT_SYSTEM_PROMPTS["zh-CN"],
    welcomeShortcuts: [...DEFAULT_WEMEDIA_AGENT_WELCOME_SHORTCUTS],
    modelMode: "inherit",
    builtin: true
  }
];

export function getDefaultWeMediaAgentProfile(
  id: WeMediaAgentId = "wemedia"
): WeMediaAgentProfile {
  return (
    DEFAULT_WEMEDIA_AGENT_PROFILES.find((profile) => profile.id === id) ??
    DEFAULT_WEMEDIA_AGENT_PROFILES[0]!
  );
}
