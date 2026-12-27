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
  createShortWorkspaceToolSharedState,
  createWritingWorkspaceToolSharedState
} from "./index";
import { createWritingReader } from "./core-reader";
import { settleWritingMutations } from "./settlement";
import { withCoreWritingView } from "./core-tool-view";
import { shortSearchDocuments } from "./search-documents";
import { textResult, type BuildWritingWorkspaceToolsInput } from "./shared";
import {
  matchingLines,
  searchQueryParameter,
  searchWholeWork
} from "../whole-work-search";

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
  const writingReader = createWritingReader(
    input,
    workspace.id,
    isScript ? "script" : "short"
  );
  const workspaceTools = isScript
    ? buildScriptWorkspaceTools({
        workspace: scriptWorkspace!,
        profile: input.scriptAgentProfile!,
        promptLocale: input.promptLocale,
        writeApprovalMode: input.writeApprovalMode ?? "request-approval",
        writingReader,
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
        writingReader,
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
  const searchInput: BuildWritingWorkspaceToolsInput = {
    workspaceType: isScript ? "script" : "short",
    workspace,
    profile,
    promptLocale: input.promptLocale,
    writingReader
  };
  const searchWork = withCoreWritingView(
    {
      ...read,
      name: "search",
      execute: async (_id, args, signal) =>
        textResult(
          await searchWholeWork(
            writingReader,
            shortSearchDocuments(
              sharedState,
              searchInput.workspace.stages.find(
                ({ stageId }) => stageId === "character_design"
              )?.title ?? ""
            ),
            (args as { query: string }).query,
            input.promptLocale,
            signal
          )
        )
    },
    searchInput,
    sharedState,
    createWritingWorkspaceToolSharedState
  );
  const search: AgentTool = {
    ...read,
    name: "search",
    label: "Search the work",
    description: `Find text in the ${workLabel} work. With query alone, search the whole work (characters, plot stages and every section's body and state, ignoring case) and get the kind and id of each matching document. Add kind and id to list every matching line of one document exactly, including agents_md. Results do not replace a full read before editing.`,
    parameters: Type.Object(
      {
        query: searchQueryParameter,
        kind: Type.Optional(Type.String()),
        id: Type.Optional(Type.String()),
        document: Type.Optional(
          Type.Union([Type.Literal("body"), Type.Literal("state")])
        ),
        offset: Type.Optional(Type.Integer({ minimum: 0 }))
      },
      { additionalProperties: false }
    ),
    execute: async (id, args, signal) => {
      const { query, ...target } = args as {
        query: string;
        kind?: string;
        id?: string;
        document?: "body" | "state";
        offset?: number;
      };
      if (!Object.keys(target).length)
        return searchWork.execute(id, { query }, signal);
      const readArgs = { ...target, offset: target.offset ?? 0, limit: 50_000 };
      if (!Check(read.parameters, readArgs))
        throw new Error(`Invalid ${workLabel} work document.`);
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
      let prepared = repairStructuredToolArguments(args, tool.parameters);
      if (
        (name === "read" || name === "edit") &&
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
