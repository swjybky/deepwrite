/**
 * Writing tools whose built-in skills require the main agent. Team members
 * may read and research, but never submit these proposals themselves: their
 * tool lists omit them and every dispatcher refuses member calls.
 */
export const MAIN_AGENT_ONLY_TOOL_NAMES = [
  "propose_distilled_experience",
  "graph_propose_network",
  "graph_propose_map",
  "graph_propose_patch"
] as const;

export function isMainAgentOnlyToolName(name: string): boolean {
  return (MAIN_AGENT_ONLY_TOOL_NAMES as readonly string[]).includes(name);
}

export const MAIN_AGENT_ONLY_TOOL_DENIAL =
  "Only the main agent can submit graph or Distilled Experience proposals.";
