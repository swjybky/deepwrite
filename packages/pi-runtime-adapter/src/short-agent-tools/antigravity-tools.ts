import { Type } from "typebox";
import { Check } from "typebox/value";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { isRecord } from "@deepwrite/shared";
import { repairStructuredToolArguments } from "../kernel/define-tool";
import type { AgentRunInput, AgentUserInputRequester } from "../runtime-types";
import type { ManualRevisionReader } from "../manual-revision-read";
import {
  SHORT_WORKSPACE_TOOL_MANIFEST,
  buildScriptWorkspaceTools,
  buildShortWorkspaceTools,
  createScriptWorkspaceToolSharedState,
  createShortWorkspaceToolSharedState
} from "./index";
import { createWritingReader } from "./core-reader";
import { settleWritingMutations } from "./settlement";
import { textResult } from "./shared";

export function buildAntigravityShortTools(
  input: AgentRunInput,
  requestUserInput: AgentUserInputRequester,
  manualRevisionReader?: ManualRevisionReader
) {
  const shortWorkspace = input.workspaceContext?.shortWorkspace;
  const scriptWorkspace = input.workspaceContext?.scriptWorkspace;
  const isScript = Boolean(scriptWorkspace);
  const workspace = scriptWorkspace ?? shortWorkspace;
  const profile = isScript ? input.scriptAgentProfile : input.agentProfile;
  if (!workspace || !profile || !input.writingCommandExecutor)
    throw new Error(
      isScript
        ? "Antigravity requires an authorized script workspace reader."
        : "Antigravity requires an authorized short workspace reader."
    );
  const sharedState = isScript
    ? createScriptWorkspaceToolSharedState(scriptWorkspace!)
    : createShortWorkspaceToolSharedState(shortWorkspace!);
  const workspaceTools = isScript
    ? buildScriptWorkspaceTools({
        workspace: scriptWorkspace!,
        profile: input.scriptAgentProfile!,
        promptLocale: input.promptLocale,
        writeApprovalMode: input.writeApprovalMode ?? "request-approval",
        writingReader: createWritingReader(
          input,
          scriptWorkspace!.id,
          "script"
        ),
        manualRevisionReader,
        requestUserInput,
        sharedState,
        includeAskUserQuestion: false
      })
    : buildShortWorkspaceTools({
        workspace: shortWorkspace!,
        profile: input.agentProfile!,
        promptLocale: input.promptLocale,
        writeApprovalMode: input.writeApprovalMode ?? "request-approval",
        writingReader: createWritingReader(input, shortWorkspace!.id, "short"),
        manualRevisionReader,
        requestUserInput,
        sharedState,
        includeAskUserQuestion: false
      });
  // Share the ordinary agent's document tools and proposal state. Auxiliary
  // tools (materials, skills, questions) are handled by the external host.
  const documentTools = workspaceTools.filter(({ name }) =>
    SHORT_WORKSPACE_TOOL_MANIFEST.unified.some((allowed) => allowed === name)
  );
  const read = documentTools.find(({ name }) => name === "read");
  const edit = documentTools.find(({ name }) => name === "edit");
  if (!read || !edit)
    throw new Error(
      isScript
        ? "Script workspace tools are unavailable."
        : "Short workspace tools are unavailable."
    );
  const workLabel = isScript ? "script" : "short";
  const list: AgentTool = {
    ...read,
    name: "list",
    label: "List workspace",
    description: `List the ${workLabel} work's stable document identifiers.`,
    parameters: Type.Object({}, { additionalProperties: false }),
    execute: (id, _args, signal) =>
      read.execute(id, { kind: "workspace", id: "workspace" }, signal)
  };
  const search: AgentTool = {
    ...read,
    name: "search",
    label: "Search a document",
    description: `Find exact text in a single ${workLabel} work document. First use list for its stable identifier.`,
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
        throw new Error(`Invalid ${workLabel} work document.`);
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
  const tools = [list, ...documentTools, search, write];
  return {
    tools: tools.map(({ name, description, parameters }) => ({
      name,
      description,
      inputSchema: { ...parameters } as Record<string, unknown>
    })),
    execute(name: string, id: string, args: unknown, signal: AbortSignal) {
      const tool = tools.find((tool) => tool.name === name);
      if (!tool) throw new Error("Invalid DeepWrite tool arguments.");
      let prepared = repairStructuredToolArguments(args, tool.parameters);
      if (
        (name === "read" || name === "edit" || name === "write") &&
        isRecord(prepared) &&
        prepared.kind === "agents_md" &&
        prepared.id === undefined
      ) {
        prepared = { ...prepared, id: "agents_md" };
      }
      if (!Check(tool.parameters, prepared))
        throw new Error("Invalid DeepWrite tool arguments.");
      return tool.execute(id, prepared, signal);
    },
    settle: (
      ids: string[],
      response?: Parameters<typeof settleWritingMutations>[2]
    ) => settleWritingMutations(sharedState, ids, response)
  };
}
