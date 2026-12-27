import {
  MAIN_AGENT_ONLY_TOOL_NAMES,
  type LocalAgentRuntime
} from "@deepwrite/contracts";

type CodexRole = LocalAgentRuntime["members"][number];

/** A native Codex subagent file for a book's `.codex/agents` folder. */
export function codexRoleFile(member: CodexRole) {
  const instructions = [
    "You are a DeepWrite team member.",
    "Complete the task assigned by the parent Codex agent and return the result to that agent.",
    "Do not create or invoke additional subagents.",
    member.tools === "full"
      ? "You may use the available DeepWrite MCP tools when the task requires them, except " +
        MAIN_AGENT_ONLY_TOOL_NAMES.join(", ") +
        ": only the parent agent submits those proposals, so return your findings to it instead."
      : member.tools === "read"
        ? "Use DeepWrite tools only for reading when the task requires them. Do not submit writes."
        : "Work from the assigned task and supplied context without calling DeepWrite tools.",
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
