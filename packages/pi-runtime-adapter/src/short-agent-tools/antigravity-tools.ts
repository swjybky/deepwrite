import { Type } from "typebox";
import { Check } from "typebox/value";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { AgentRunInput, AgentUserInputRequester } from "../runtime-types";
import {
  buildShortWorkspaceTools,
  createShortWorkspaceToolSharedState
} from "./index";
import { createWritingReader } from "./core-reader";
import { settleWritingMutations } from "./settlement";
import { textResult } from "./shared";

export function buildAntigravityShortTools(
  input: AgentRunInput,
  requestUserInput: AgentUserInputRequester
) {
  const workspace = input.workspaceContext?.shortWorkspace;
  const profile = input.agentProfile;
  if (!workspace || !profile || !input.writingCommandExecutor)
    throw new Error(
      "Antigravity requires an authorized short workspace reader."
    );
  const sharedState = createShortWorkspaceToolSharedState(workspace);
  const [read, edit] = buildShortWorkspaceTools({
    workspace,
    profile,
    promptLocale: input.promptLocale,
    writeApprovalMode: input.writeApprovalMode ?? "request-approval",
    writingReader: createWritingReader(input, workspace.id, "short"),
    requestUserInput,
    sharedState,
    includeAskUserQuestion: false
  }).filter(({ name }) => name === "read" || name === "edit");
  if (!read || !edit) throw new Error("Short workspace tools are unavailable.");
  const list: AgentTool = {
    ...read,
    name: "list",
    label: "List workspace",
    description: "List the short work's stable document identifiers.",
    parameters: Type.Object({}, { additionalProperties: false }),
    execute: (id, _args, signal) =>
      read.execute(id, { kind: "workspace", id: "workspace" }, signal)
  };
  const search: AgentTool = {
    ...read,
    name: "search",
    label: "Search a document",
    description:
      "Find exact text in a single short work document. First use list for its stable identifier.",
    parameters: Type.Object(
      {
        kind: Type.String(),
        id: Type.String(),
        document: Type.Optional(
          Type.Union([Type.Literal("body"), Type.Literal("state")])
        ),
        query: Type.String({ minLength: 1, maxLength: 500 }),
        offset: Type.Optional(Type.Integer({ minimum: 0 }))
      },
      { additionalProperties: false }
    ),
    execute: async (id, args, signal) => {
      const { query, ...target } = args as {
        query: string;
        kind: string;
        id: string;
        document?: "body" | "state";
        offset?: number;
      };
      const readArgs = { ...target, offset: target.offset ?? 0, limit: 50_000 };
      if (!Check(read.parameters, readArgs))
        throw new Error("Invalid short work document.");
      const result = await read.execute(id, readArgs, signal);
      const matches = result.content
        .flatMap((part) =>
          part.type === "text"
            ? part.text
                .split("\n")
                .filter((line) => line.includes(query))
                .map((line) => line.slice(0, 500))
            : []
        )
        .slice(0, 50);
      return textResult(
        matches.length
          ? matches.join("\n")
          : "No matches in this document slice."
      );
    }
  };
  const write: AgentTool = {
    ...edit,
    name: "write",
    label: "Write document",
    description: `Submit new or replacement text for an existing document via the edit proposal tool. ${edit.description}`
  };
  const tools = [list, read, search, edit, write];
  return {
    tools: tools.map(({ name, description, parameters }) => ({
      name,
      description,
      inputSchema: { ...parameters } as Record<string, unknown>
    })),
    execute(name: string, id: string, args: unknown, signal: AbortSignal) {
      const tool = tools.find((tool) => tool.name === name);
      if (!tool || !Check(tool.parameters, args))
        throw new Error("Invalid DeepWrite tool arguments.");
      return tool.execute(id, args, signal);
    },
    settle: (
      ids: string[],
      response?: Parameters<typeof settleWritingMutations>[2]
    ) => settleWritingMutations(sharedState, ids, response)
  };
}
