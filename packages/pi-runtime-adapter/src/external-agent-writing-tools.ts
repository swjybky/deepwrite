import {
  WRITE_APPROVAL_QUESTION_ID,
  type AgentRuntimeRef
} from "@deepwrite/contracts";
import { toRuntimeEvents } from "./event-mapping";
import { isWriteProposalEvent } from "./kernel/write-approval-gate";
import { buildAntigravityLongTools } from "./long-agent-tools/antigravity-tools";
import type {
  AgentRunInput,
  AgentRuntimeEvent,
  AgentUserInputRequester
} from "./runtime-types";
import { buildAntigravityShortTools } from "./short-agent-tools/antigravity-tools";
import { buildAntigravityWeMediaTools } from "./wemedia-agent-tools/antigravity-tools";
import { renderWriteApprovalResults } from "./write-approval";

export function createExternalAgentWritingTools(
  input: AgentRunInput,
  runtime: AgentRuntimeRef,
  requestUserInput: AgentUserInputRequester,
  emit: (event: AgentRuntimeEvent) => void
) {
  const settles = input.workspaceContext?.longWorkspace
    ? undefined
    : input.workspaceContext?.wemediaWorkspace
      ? buildAntigravityWeMediaTools(input, requestUserInput)
      : buildAntigravityShortTools(input, requestUserInput);
  const workspace = settles ?? buildAntigravityLongTools(input);
  const ids = { runId: input.runId, sessionId: input.sessionId };
  return {
    tools: workspace.tools,
    async execute(
      name: string,
      toolCallId: string,
      args: unknown,
      signal: AbortSignal,
      onWaitForApproval?: () => void,
      onProposalSubmitted?: () => void
    ) {
      signal.throwIfAborted();
      const result = await workspace.execute(name, toolCallId, args, signal);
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
      // Long-form edits can stream against the pending proposal overlay.
      // Deletions need the review outcome before the agent can continue.
      if (
        !submitted ||
        input.writeApprovalMode === "auto-approve" ||
        (!settles && name !== "delete")
      )
        return { content: result.content };
      onWaitForApproval?.();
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
