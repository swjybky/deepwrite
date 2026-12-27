import {
  MAIN_AGENT_ONLY_TOOL_NAMES,
  type LocalAgentRuntime
} from "@deepwrite/contracts";

import { memberFileNames } from "./work-mapping-layout";

type Member = LocalAgentRuntime["members"][number];

function roleFile(member: Member, files: boolean) {
  const { nativeName, description, tools, prompt } = member;
  if (!/^[a-z0-9][a-z0-9_-]*$/u.test(nativeName))
    throw new Error("Invalid Pi role.");
  const allowed =
    tools === "none"
      ? []
      : ["mcp:deepwrite_member", ...(files ? ["mcp:deepwrite_files"] : [])];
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

export function piProjectFiles(members: readonly Member[], files = true) {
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
      content: roleFile(member, files)
    }))
  ];
}
