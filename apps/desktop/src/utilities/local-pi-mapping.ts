import {
  MAIN_AGENT_ONLY_TOOL_NAMES,
  type LocalAgentRuntime
} from "@deepwrite/contracts";

import { READ_ONLY_LOCAL_TOOLS } from "./local-agent-members";
import { memberFileNames } from "./work-mapping-layout";

// Pi reads copies through its own file server instead of `read_copy`.
const piReadTools = [...READ_ONLY_LOCAL_TOOLS].filter(
  (name) => name !== "read_copy"
);

type Member = LocalAgentRuntime["members"][number];

function roleFile(
  member: Member,
  available: readonly string[],
  files: boolean
) {
  const { nativeName, description, tools, prompt } = member;
  if (!/^[a-z0-9][a-z0-9_-]*$/u.test(nativeName))
    throw new Error("Invalid Pi role.");
  const allowed =
    tools === "full"
      ? ["mcp:deepwrite_member"]
      : tools === "read"
        ? piReadTools
            .filter((name) => available.includes(name))
            .map((name) => "mcp:deepwrite_member/" + name)
        : [];
  if (files && tools !== "none")
    allowed.push(
      tools === "full" ? "mcp:deepwrite_files" : "mcp:deepwrite_files/read"
    );
  const excluded = MAIN_AGENT_ONLY_TOOL_NAMES.map(
    (name) => "mcp__deepwrite_member__" + name
  );
  return [
    "---",
    "name: " + nativeName,
    "description: " + JSON.stringify(description),
    "advertise: true",
    "systemPromptMode: replace",
    "inheritProjectContext: false",
    "inheritGlobalContext: false",
    "inheritSkills: false",
    "extensions:",
    "async: false",
    // DeepWrite checks writing proposals and receipts. Pi's automatic code
    // review contract would ask authors for git diffs and command reports.
    'acceptance: {"level":"none","reason":"DeepWrite validates writing proposals and team receipts."}',
    "tools: " + allowed.join(", "),
    "excludeTools: " + excluded.join(", "),
    "---",
    prompt,
    ""
  ].join("\n");
}

export function piProjectFiles(
  members: readonly Member[],
  available: readonly string[] = piReadTools,
  files = true
) {
  const settings = {
    packages: [
      {
        source: "npm:pi-subagents",
        autoload: false,
        prompts: [],
        skills: ["!council-mode"]
      }
    ],
    subagents: { disableBuiltins: true, agentExcludeDirs: ["../.agents"] }
  };
  const names = memberFileNames(members);
  return [
    {
      path: ".pi/settings.json",
      content: JSON.stringify(settings, null, 2) + "\n"
    },
    ...members.map((member, index) => ({
      path: ".pi/agents/" + names[index] + ".md",
      content: roleFile(member, available, files)
    }))
  ];
}
