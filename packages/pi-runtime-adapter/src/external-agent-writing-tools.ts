import {
  isWorkGraphWriteToolName,
  WRITE_APPROVAL_QUESTION_ID,
  workGraphBook,
  type AgentRuntimeRef,
  type AgentUserInputSource
} from "@deepwrite/contracts";
import { toRuntimeEvents } from "./event-mapping";
import {
  isWriteProposalEvent,
  requiresMandatoryManualApproval
} from "./kernel/write-approval-gate";
import { withBookRanksTool } from "./rank-radar-tool";
import { buildManualRevisionExperienceTool } from "./manual-revision-experience-tool";
import { createCoreManualRevisionReader } from "./manual-revision-read";
import { creationWorkspaceBook } from "./builtin-workspace-skills";
import { buildAntigravityLongTools } from "./long-agent-tools/antigravity-tools";
import { createPresetManagementRuntime } from "./preset-management-runtime";
import type {
  AgentRunInput,
  AgentRuntimeEvent,
  AgentUserInputRequester
} from "./runtime-types";
import { buildAntigravityShortTools } from "./short-agent-tools/antigravity-tools";
import { buildAntigravityWeMediaTools } from "./wemedia-agent-tools/antigravity-tools";
import { buildWorkGraphTools } from "./work-graph-tools";
import { renderWriteApprovalResults } from "./write-approval";

export function createExternalAgentWritingTools(
  input: AgentRunInput,
  runtime: AgentRuntimeRef,
  requestUserInput: AgentUserInputRequester,
  emit: (event: AgentRuntimeEvent) => void
) {
  let activeWaitForApproval:
    ((source?: AgentUserInputSource) => void) | undefined;
  const trackedRequestUserInput: AgentUserInputRequester = (
    request,
    requestSignal
  ) => {
    activeWaitForApproval?.(request.source);
    return requestUserInput(request, requestSignal);
  };
  const binding = creationWorkspaceBook(input.workspaceContext);
  const manualRevisionReader = binding
    ? createCoreManualRevisionReader(input, binding.workspace, binding.bookId)
    : undefined;
  const settles = input.workspaceContext?.longWorkspace
    ? undefined
    : input.workspaceContext?.wemediaWorkspace
      ? buildAntigravityWeMediaTools(
          input,
          trackedRequestUserInput,
          manualRevisionReader
        )
      : buildAntigravityShortTools(
          input,
          trackedRequestUserInput,
          manualRevisionReader
        );
  const workspace =
    settles ?? buildAntigravityLongTools(input, manualRevisionReader);
  const experienceTool = manualRevisionReader
    ? buildManualRevisionExperienceTool(manualRevisionReader, input)
    : undefined;
  const graphBook = workGraphBook(input.workspaceContext);
  const graphTools =
    graphBook &&
    input.workGraphBridge &&
    !input.workspaceContext?.libraryWorkspace
      ? buildWorkGraphTools({
          book: graphBook,
          bridge: input.workGraphBridge,
          writeApprovalMode: input.writeApprovalMode ?? "request-approval",
          promptLocale: input.promptLocale
        })
      : [];
  const presetManagement = createPresetManagementRuntime(
    input,
    trackedRequestUserInput
  );
  const executableTools = withBookRanksTool(
    [
      ...(experienceTool ? [experienceTool] : []),
      ...graphTools,
      ...presetManagement.tools
    ],
    input.workspaceContext?.wemediaWorkspace ? undefined : input.rankRadar
  );
  const allTools = [
    ...workspace.tools,
    ...executableTools.map(({ name, description, parameters }) => ({
      name,
      description,
      inputSchema: { ...parameters } as Record<string, unknown>
    }))
  ];
  const ids = { runId: input.runId, sessionId: input.sessionId };
  return {
    tools: allTools,
    async execute(
      name: string,
      toolCallId: string,
      args: unknown,
      signal: AbortSignal,
      onWaitForApproval?: (source?: AgentUserInputSource) => void,
      onProposalSubmitted?: () => void
    ) {
      signal.throwIfAborted();
      const tool = allTools.find(({ name: toolName }) => toolName === name);
      if (!tool) throw new Error("Invalid DeepWrite tool arguments.");
      const executable = executableTools.find(
        ({ name: toolName }) => toolName === name
      );
      const previousWait = activeWaitForApproval;
      activeWaitForApproval = onWaitForApproval;
      let result: Awaited<ReturnType<typeof workspace.execute>>;
      try {
        const preparedArgs = executable?.prepareArguments
          ? executable.prepareArguments(args)
          : args;
        result = executable
          ? await executable.execute(toolCallId, preparedArgs, signal)
          : await workspace.execute(name, toolCallId, args, signal);
      } finally {
        activeWaitForApproval = previousWait;
      }
      if (signal.aborted) {
        settles?.settle([toolCallId]);
        signal.throwIfAborted();
      }
      const events = toRuntimeEvents(
        {
          type: "tool_execution_end",
          toolName: name,
          toolCallId,
          isError: false,
          result
        },
        ids,
        runtime,
        `${input.runId}_assistant`
      );
      for (const event of events) emit(event);
      const submitted = events.some(isWriteProposalEvent);
      if (submitted) onProposalSubmitted?.();
      const isGraphProposal = isWorkGraphWriteToolName(name);
      const mandatoryManual = events.some(requiresMandatoryManualApproval);
      // Long-form edits can stream against the pending proposal overlay.
      // Deletions need the review outcome before the agent can continue, and
      // mandatory manual proposals always pause even in auto-approve mode.
      if (
        !submitted ||
        (!mandatoryManual &&
          (input.writeApprovalMode === "auto-approve" ||
            (!settles && name !== "delete" && !isGraphProposal)))
      )
        return { content: result.content };
      onWaitForApproval?.("write_approval");
      const response = await requestUserInput(
        {
          toolCallId,
          source: "write_approval",
          questions: [
            {
              id: WRITE_APPROVAL_QUESTION_ID,
              question:
                input.promptLocale === "en-US"
                  ? "Waiting for review of these changes."
                  : "等待用户审批本步修改。"
            }
          ],
          writeApproval: { toolCallIds: [toolCallId] }
        },
        signal
      );
      settles?.settle([toolCallId], response.writeApproval);
      return {
        content: [
          {
            type: "text" as const,
            text: renderWriteApprovalResults(
              response.writeApproval,
              input.promptLocale
            )
          }
        ]
      };
    }
  };
}
