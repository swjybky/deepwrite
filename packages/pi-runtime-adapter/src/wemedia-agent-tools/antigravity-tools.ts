import { Type } from "typebox";
import { Check } from "typebox/value";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { repairStructuredToolArguments } from "../kernel/define-tool";
import type { AgentRunInput, AgentUserInputRequester } from "../runtime-types";
import type { ManualRevisionReader } from "../manual-revision-read";
import { textResult } from "../short-agent-tools/shared";
import {
  matchingLines,
  searchQueryParameter,
  searchWholeWork
} from "../whole-work-search";
import {
  buildWeMediaWorkspaceTools,
  createWeMediaWorkspaceToolSharedState,
  createWeMediaWritingReader,
  currentWeMediaWorkspace,
  settleWeMediaMutations
} from "./index";

const DOCUMENT_TOOL_NAMES = new Set(["read", "edit", "create", "delete"]);

export function buildAntigravityWeMediaTools(
  input: AgentRunInput,
  requestUserInput: AgentUserInputRequester,
  manualRevisionReader?: ManualRevisionReader
) {
  const workspace = input.workspaceContext?.wemediaWorkspace;
  const profile = input.wemediaAgentProfile;
  if (!workspace || !profile || !input.writingCommandExecutor)
    throw new Error(
      "Antigravity requires an authorized WeMedia workspace reader."
    );
  const sharedState = createWeMediaWorkspaceToolSharedState(workspace);
  const writingReader = createWeMediaWritingReader(input, workspace.id);
  const workspaceTools = buildWeMediaWorkspaceTools({
    workspace,
    profile,
    promptLocale: input.promptLocale,
    writeApprovalMode: input.writeApprovalMode ?? "request-approval",
    writingReader,
    manualRevisionReader,
    requestUserInput,
    sharedState,
    includeAskUserQuestion: false
  });
  const documentTools = workspaceTools.filter(({ name }) =>
    DOCUMENT_TOOL_NAMES.has(name)
  );
  const read = documentTools.find(({ name }) => name === "read");
  const edit = documentTools.find(({ name }) => name === "edit");
  if (!read || !edit)
    throw new Error("WeMedia workspace tools are unavailable.");
  const list: AgentTool = {
    ...read,
    name: "list",
    label: "List workspace",
    description:
      "List the WeMedia article's enabled stages, active stage, and AGENTS.md summary.",
    parameters: Type.Object({}, { additionalProperties: false }),
    execute: (id, _args, signal) =>
      read.execute(id, { kind: "workspace" }, signal)
  };
  const search: AgentTool = {
    ...read,
    name: "search",
    label: "Search the work",
    description:
      "Find text in the WeMedia article. With query alone, search every enabled stage (ignoring case) and get the id of each matching stage. Add kind=stage and id, or kind=agents_md, to list every matching line of one document exactly. Results do not replace a full read before overwriting.",
    parameters: Type.Object(
      {
        query: searchQueryParameter,
        kind: Type.Optional(
          Type.Union([Type.Literal("stage"), Type.Literal("agents_md")])
        ),
        id: Type.Optional(Type.String()),
        offset: Type.Optional(Type.Integer({ minimum: 0 }))
      },
      { additionalProperties: false }
    ),
    execute: async (id, args, signal) => {
      const { query, ...target } = args as {
        query: string;
        kind?: "stage" | "agents_md";
        id?: string;
        offset?: number;
      };
      if (!Object.keys(target).length) {
        // A directory read waits for queued changes and refreshes the stages.
        await read.execute(id, { kind: "workspace" }, signal);
        return textResult(
          await searchWholeWork(
            writingReader,
            currentWeMediaWorkspace(sharedState).stages.map((stage) => ({
              documentId: stage.id,
              kind: "stage",
              id: stage.id,
              title: stage.title,
              pendingContent: stage.content
            })),
            query,
            input.promptLocale,
            signal
          )
        );
      }
      const readArgs = { ...target, offset: target.offset ?? 0, limit: 50_000 };
      if (!Check(read.parameters, readArgs))
        throw new Error("Invalid WeMedia work document.");
      return textResult(
        matchingLines(await read.execute(id, readArgs, signal), query)
      );
    }
  };
  const tools = [list, ...documentTools, search];
  return {
    tools: tools.map(({ name, description, parameters }) => ({
      name,
      description,
      inputSchema: { ...parameters } as Record<string, unknown>
    })),
    execute(name: string, id: string, args: unknown, signal: AbortSignal) {
      const tool = tools.find((tool) => tool.name === name);
      if (!tool) throw new Error("Invalid DeepWrite tool arguments.");
      const prepared = repairStructuredToolArguments(args, tool.parameters);
      if (!Check(tool.parameters, prepared))
        throw new Error("Invalid DeepWrite tool arguments.");
      return tool.execute(id, prepared, signal);
    },
    settle: (
      ids: string[],
      response?: Parameters<typeof settleWeMediaMutations>[2]
    ) => settleWeMediaMutations(sharedState, ids, response)
  };
}
