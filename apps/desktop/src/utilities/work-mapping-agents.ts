import {
  MAIN_AGENT_ONLY_TOOL_NAMES,
  type AntigravityMappedSubagent
} from "@deepwrite/contracts";
import { READ_ONLY_LOCAL_TOOLS } from "./local-agent-members";
import { codexRoleFile } from "./local-codex-role";
import { piProjectFiles } from "./local-pi-mapping";
import {
  AGENT_DIRECTORIES,
  mappedRole,
  memberFileNames,
  type MappedAgent
} from "./work-mapping-layout";

interface Member {
  nativeName: string;
  name: string;
  description: string;
  prompt: string;
  tools: "full" | "read" | "none";
  modelTier?: AntigravityMappedSubagent["modelTier"] | undefined;
}
interface AgentFile {
  path: string;
  content: string;
}

/**
 * Antigravity 1.6 silently cuts a rule file at about 24 KB and leaves out
 * whole files past about 48 KB, so long rules are split.
 */
const MAX_RULE_BYTES = 20_000;

function splitRules(text: string): string[] {
  const parts: string[] = [];
  let part = "";
  let size = 0;
  for (const line of text.split(/(?<=\n)/u)) {
    // 5,000 UTF-16 units never exceed 15,000 bytes.
    for (const piece of line.match(/[\s\S]{1,5000}/gu) ?? []) {
      const bytes = Buffer.byteLength(piece);
      if (part && size + bytes > MAX_RULE_BYTES) {
        parts.push(part);
        part = "";
        size = 0;
      }
      part += piece;
      size += bytes;
    }
  }
  if (part.trim()) parts.push(part);
  return parts;
}

const ruleFiles = (name: string, text: string): AgentFile[] =>
  splitRules(text).map((part, index) => ({
    path: `${AGENT_DIRECTORIES.antigravity}/rules/${name}${index ? `-${index + 1}` : ""}.md`,
    content: `---\ntrigger: always_on\n---\n${part.trimEnd()}\n`
  }));

/** Members with DeepWrite tools inherit the run's MCP server; DW presets run tool-free; the others read copies. */
export function antigravityAgentFile(member: Member) {
  const tools = {
    none: "tools: []",
    full: "inheritMcp: true\ntools: [read_file, edit_file, write_file]",
    read: "tools: [read_file]"
  }[member.tools];
  return `---\nname: ${member.nativeName}\ndescription: ${JSON.stringify(member.description || member.name)}\nsubagent: true\nmainAgent: false\nmodel: ${member.modelTier ?? "inherit"}\n${tools}\n---\n${member.prompt}\n`;
}

function claudeAgentFile(member: Member) {
  const tool = (name: string) => `mcp__deepwrite__${name}`;
  const tools = {
    // Claude Code reads an empty `tools` list as every tool.
    none: `disallowedTools: ["mcp__*", Agent, Skill]`,
    full: `disallowedTools: [${["Agent", "Skill", ...MAIN_AGENT_ONLY_TOOL_NAMES.map(tool)].join(", ")}]`,
    read: `tools: [${[...READ_ONLY_LOCAL_TOOLS].map(tool).join(", ")}]`
  }[member.tools];
  return `---\nname: ${member.nativeName}\ndescription: ${JSON.stringify(`${member.name} — ${member.description}`)}\nmodel: inherit\nbackground: false\nomitClaudeMd: true\n${tools}\n---\n${member.prompt}\n`;
}

/** Rules, settings and subagents in the native format of one local agent. */
export function agentProjectFiles(
  agent: MappedAgent,
  input: { instructions: string; rules: string },
  members: readonly Member[]
): AgentFile[] {
  const directory = AGENT_DIRECTORIES[agent];
  const roles = members.map((member) => ({
    ...member,
    description: `${member.name} — ${member.description}`
  }));
  const names = memberFileNames(roles);
  switch (agent) {
    case "antigravity": {
      const roster = members.length
        ? `\n\nAvailable subagents (use the names after the colon as TypeName):\n${members
            .map(
              ({ name, nativeName }) =>
                `- ${JSON.stringify(name)}: ${nativeName}`
            )
            .join("\n")}`
        : "";
      return [
        ...ruleFiles("role", mappedRole(input.instructions, input.rules)),
        ...ruleFiles("deepwrite", input.rules + roster),
        ...members.map((member, index) => ({
          path: `${directory}/agents/${names[index]}.md`,
          content: antigravityAgentFile(member)
        }))
      ];
    }
    case "claude-code":
      // The role goes in the system prompt. Claude Code presents this file
      // as project context, which fits the working rules.
      return [
        { path: `${directory}/CLAUDE.md`, content: `${input.rules}\n` },
        ...members.map((member, index) => ({
          path: `${directory}/agents/${names[index]}.md`,
          content: claudeAgentFile(member)
        }))
      ];
    case "codex":
      return [
        {
          path: `${directory}/config.toml`,
          content: `developer_instructions = ${JSON.stringify(input.instructions)}\n`
        },
        ...roles.map((member, index) => ({
          path: `${directory}/agents/${names[index]}.toml`,
          content: codexRoleFile(member)
        }))
      ];
    case "pi":
      return [
        {
          path: `${directory}/APPEND_SYSTEM.md`,
          content: `${input.instructions}\n`
        },
        ...piProjectFiles(roles)
      ];
  }
}
