import { Type } from "typebox";
import { Check } from "typebox/value";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { repairStructuredToolArguments } from "../kernel/define-tool";
import type { ManualRevisionReader } from "../manual-revision-read";
import type { AgentRunInput, AgentUserInputRequester } from "../runtime-types";
import {
  buildAcademicWorkspaceTools,
  createAcademicWorkspaceToolSharedState,
  createAcademicWritingReader,
  settleAcademicMutations
} from "./index";

const DOCUMENT_TOOL_NAMES = new Set([
  "read",
  "search",
  "create",
  "edit",
  "delete"
]);

export function buildAntigravityAcademicTools(
  input: AgentRunInput,
  requestUserInput: AgentUserInputRequester,
  manualRevisionReader?: ManualRevisionReader
) {
  const workspace = input.workspaceContext?.academicWorkspace;
  const profile = input.academicAgentProfile;
  if (!workspace || !profile || !input.writingCommandExecutor) {
    throw new Error(
      "Antigravity requires an authorized academic workspace reader."
    );
  }
  const sharedState = createAcademicWorkspaceToolSharedState(workspace);
  const writingReader = createAcademicWritingReader(input, workspace.id);
  const workspaceTools = buildAcademicWorkspaceTools({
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
  if (!read || !edit) {
    throw new Error("Academic workspace tools are unavailable.");
  }
  const english = input.promptLocale === "en-US";
  const { prepareArguments: _prepare, ...readBase } = read;
  const list: AgentTool = {
    ...readBase,
    name: "list",
    label: english ? "List academic workspace" : "列出学术作品目录",
    description: english
      ? "List the academic work's live three-zone directory: foundation, reference cards (with citeKey), framework stages, chapters, and sections."
      : "列出学术作品实时三区目录：研究基石、文献与证据卡（含 citeKey）、论证框架阶段、章与小节（含本轮待审临时对象）。",
    parameters: Type.Object({}, { additionalProperties: false }),
    execute: (id, _args, signal) =>
      read.execute(id, { kind: "workspace", id: "workspace" }, signal)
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
    settle: (
      ids: string[],
      response?: Parameters<typeof settleAcademicMutations>[2]
    ) => settleAcademicMutations(sharedState, ids, response)
  };
}
