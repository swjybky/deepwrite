import {
  MAIN_AGENT_ONLY_TOOL_NAMES,
  type LocalAgentRuntime
} from "@deepwrite/contracts";

type CodexRole = LocalAgentRuntime["members"][number];

/** A native Codex subagent file for a book's `.codex/agents` folder. */
export function codexRoleFile(member: CodexRole) {
  const instructions = [
    "You are a DeepWrite team member. Complete the task from the parent agent and return the result to it.",
    "Do not create or invoke additional subagents.",
    member.tools === "none"
      ? "Work from the assigned task and the context supplied with it."
      : "Use the DeepWrite MCP tools as the task requires. Only the parent agent can submit " +
        MAIN_AGENT_ONLY_TOOL_NAMES.join(", ") +
        ", so return those findings to it instead.",
    member.prompt.trim()
  ]
    .filter(Boolean)
    .join("\n\n");
  return [
    `name = ${JSON.stringify(member.nativeName)}`,
    `description = ${JSON.stringify(member.description.trim() || member.nativeName)}`,
    `developer_instructions = ${JSON.stringify(instructions)}`,
    ""
  ].join("\n");
}
