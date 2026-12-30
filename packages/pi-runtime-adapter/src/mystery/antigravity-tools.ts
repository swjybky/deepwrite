import { Type } from "typebox";
import { Check } from "typebox/value";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  mysteryDocumentTargetKey,
  type AgentWriteApprovalResponse
} from "@deepwrite/contracts";
import { repairStructuredToolArguments } from "../kernel/define-tool";
import type { ManualRevisionReader } from "../manual-revision-read";
import type { AgentRunInput, AgentUserInputRequester } from "../runtime-types";
import { renderMysteryNavigation } from "./prompts-navigation";
import {
  buildMysteryWorkspaceTools,
  createMysteryToolContext,
  createMysteryWorkspaceToolSharedState
} from "./tools";

const DOCUMENT_TOOL_NAMES = new Set([
  "read",
  "search",
  "create",
  "edit",
  "delete"
]);

export function buildAntigravityMysteryTools(
  input: AgentRunInput,
  requestUserInput: AgentUserInputRequester,
  manualRevisionReader?: ManualRevisionReader
) {
  const workspace = input.workspaceContext?.mysteryWorkspace;
  const profile = input.mysteryAgentProfile;
  if (!workspace || !profile || !input.mysteryCommandExecutor) {
    throw new Error(
      "Antigravity requires an authorized mystery workspace reader."
    );
  }
  const sharedState = createMysteryWorkspaceToolSharedState();
  const clearListeners: Array<() => void> = [];
  const toolInput = {
    promptLocale: input.promptLocale,
    workspace,
    profile,
    sessionId: input.sessionId,
    runId: input.runId,
    writeApprovalMode: input.writeApprovalMode ?? "request-approval",
    manualRevisionReader,
    executor: input.mysteryCommandExecutor,
    requestUserInput,
    includeAskUserQuestion: false,
    onContextCompacted(listener: () => void) {
      clearListeners.push(listener);
    },
    sharedState
  } as const;
  const workspaceTools = buildMysteryWorkspaceTools(toolInput);
  const documentTools = workspaceTools.filter(({ name }) =>
    DOCUMENT_TOOL_NAMES.has(name)
  );
  const read = documentTools.find(({ name }) => name === "read");
  const edit = documentTools.find(({ name }) => name === "edit");
  if (!read || !edit) {
    throw new Error("Mystery workspace tools are unavailable.");
  }
  const listContext = createMysteryToolContext(toolInput);
  const english = input.promptLocale === "en-US";
  const { prepareArguments: _prepare, ...readBase } = read;
  const list: AgentTool = {
    ...readBase,
    name: "list",
    label: english ? "List mystery workspace" : "列出剧本杀五阶目录与矩阵",
    description: english
      ? "List the mystery work's live five-stage directory, board specification, and roles × acts character-count matrix."
      : "列出剧本杀实时五阶段目录、盘面规格（人数/幕数/人称）与角色×幕二维字数矩阵（含本轮未落盘修改）。",
    parameters: Type.Object({}, { additionalProperties: false }),
    execute: async (_id, _args, signal) => {
      const { effectiveIndex } = await listContext.loadEffectiveIndex(signal);
      const overlaidAgentsMd = sharedState.proposalOverlay.documents.get(
        mysteryDocumentTargetKey({ kind: "agents_md" })
      )?.content;
      const text = renderMysteryNavigation({
        title: effectiveIndex.title,
        genre: effectiveIndex.genre,
        focus: workspace.focus,
        workspaceIndex: effectiveIndex,
        agentsMd: overlaidAgentsMd ?? workspace.agentsMd
      });
      return {
        content: [{ type: "text" as const, text }],
        details: { kind: "none" as const }
      };
    }
  };
  const tools = [list, ...documentTools];
  return {
    tools: tools.map(({ name, description, parameters }) => ({
      name,
      description,
      inputSchema: { ...parameters } as Record<string, unknown>
    })),
    execute(name: string, id: string, args: unknown, signal: AbortSignal) {
      const tool = tools.find((item) => item.name === name);
      if (!tool) throw new Error("Invalid DeepWrite tool arguments.");
      const normalized = tool.prepareArguments
        ? tool.prepareArguments(args)
        : args;
      const prepared = repairStructuredToolArguments(
        normalized,
        tool.parameters
      );
      if (!Check(tool.parameters, prepared)) {
        throw new Error("Invalid DeepWrite tool arguments.");
      }
      return tool.execute(id, prepared, signal);
    },
    settle(_ids: string[], _response?: AgentWriteApprovalResponse) {
      sharedState.proposalOverlay.clear();
      for (const listener of clearListeners) listener();
    }
  };
}
