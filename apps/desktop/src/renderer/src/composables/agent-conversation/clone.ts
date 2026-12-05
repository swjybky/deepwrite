import { unwrapMessageValue } from "./message-mutations";
import { toRaw } from "vue";
import { stripModelCallSnapshot } from "@deepwrite/contracts/renderer";
import type { AgentEvaluationSnapshot } from "@deepwrite/contracts";
import { isRecord, jsonClone } from "@deepwrite/shared";
import type {
  AgentEditProposal,
  AgentSubagentRun,
  AgentTextDiffHunk,
  AgentTextDiffLine,
  ChatMessage
} from "../../types/conversation";

export function cloneTextDiffLine(line: AgentTextDiffLine): AgentTextDiffLine {
  line = toRaw(line);
  return { ...line };
}

export function cloneTextDiffHunk(hunk: AgentTextDiffHunk): AgentTextDiffHunk {
  hunk = toRaw(hunk);
  return {
    ...hunk,
    lines: hunk.lines.map(cloneTextDiffLine)
  };
}

export function cloneJsonRecord<Value>(value: Value): Value {
  return jsonClone(toRaw(value));
}

export function cloneEditProposal(
  proposal: AgentEditProposal
): AgentEditProposal {
  try {
    return cloneJsonRecord(proposal);
  } catch {
    proposal = toRaw(proposal);
    return {
      ...proposal,
      toolCallIds: [...proposal.toolCallIds],
      hunks: proposal.hunks.map(cloneTextDiffHunk)
    };
  }
}

export function cloneSubagentRun(run: AgentSubagentRun): AgentSubagentRun {
  run = toRaw(run);
  return {
    ...run,
    runtime: { ...run.runtime },
    ...(run.retry ? { retry: { ...run.retry } } : {}),
    ...(run.usage ? { usage: { ...run.usage } } : {}),
    ...(run.batchTask
      ? {
          batchTask: {
            ...run.batchTask,
            dependsOn: [...run.batchTask.dependsOn]
          }
        }
      : {}),
    ...(run.draw ? { draw: { ...run.draw } } : {}),
    ...(run.dwPreset
      ? {
          dwPreset: {
            ...run.dwPreset,
            variants: run.dwPreset.variants.map((variant) => ({ ...variant })),
            ...(run.dwPreset.warnings
              ? { warnings: [...run.dwPreset.warnings] }
              : {})
          }
        }
      : {}),
    ...(run.modelCalls
      ? { modelCalls: run.modelCalls.map(stripModelCallSnapshot) }
      : {}),
    toolCalls: run.toolCalls.map((toolCall) => ({ ...toolCall })),
    processingSteps: run.processingSteps.map((step) => ({ ...step }))
  };
}

export function cloneJsonValue(value: unknown): unknown {
  try {
    return structuredClone(value);
  } catch {
    return jsonClone(value);
  }
}

const EVALUATION_HISTORY_ROLES = new Set(["user", "assistant", "tool"]);

export function parseAgentEvaluationSnapshot(
  value: unknown
): AgentEvaluationSnapshot | undefined {
  if (!isRecord(value) || value.schemaVersion !== 1) return undefined;
  if (
    typeof value.capturedAt !== "string" ||
    !Number.isFinite(Date.parse(value.capturedAt)) ||
    typeof value.systemPrompt !== "string" ||
    !isRecord(value.runtimeContext) ||
    (value.runtimeContext.kind !== "initial-session-context" &&
      value.runtimeContext.kind !== "turn-context") ||
    typeof value.runtimeContext.text !== "string" ||
    !Array.isArray(value.tools)
  ) {
    return undefined;
  }
  const tools: AgentEvaluationSnapshot["tools"] = [];
  for (const rawTool of value.tools) {
    if (!isRecord(rawTool) || typeof rawTool.description !== "string") {
      return undefined;
    }
    const name = typeof rawTool.name === "string" ? rawTool.name.trim() : "";
    if (!name) return undefined;
    const label =
      rawTool.label === undefined
        ? undefined
        : typeof rawTool.label === "string"
          ? rawTool.label.trim()
          : "";
    if (rawTool.label !== undefined && !label) return undefined;
    const executionMode =
      rawTool.executionMode === undefined
        ? undefined
        : typeof rawTool.executionMode === "string"
          ? rawTool.executionMode.trim()
          : "";
    if (rawTool.executionMode !== undefined && !executionMode) return undefined;
    tools.push({
      name,
      description: rawTool.description,
      inputSchema: rawTool.inputSchema,
      ...(label !== undefined ? { label } : {}),
      ...(executionMode !== undefined ? { executionMode } : {})
    });
  }
  let conversationHistory:
    NonNullable<AgentEvaluationSnapshot["conversationHistory"]> | undefined;
  if (value.conversationHistory !== undefined) {
    if (!Array.isArray(value.conversationHistory)) return undefined;
    conversationHistory = [];
    for (const rawItem of value.conversationHistory) {
      if (
        !isRecord(rawItem) ||
        typeof rawItem.role !== "string" ||
        !EVALUATION_HISTORY_ROLES.has(rawItem.role) ||
        typeof rawItem.text !== "string" ||
        rawItem.text.length > 8_000 ||
        (rawItem.isError !== undefined && typeof rawItem.isError !== "boolean")
      ) {
        return undefined;
      }
      const toolName =
        rawItem.toolName === undefined
          ? undefined
          : typeof rawItem.toolName === "string"
            ? rawItem.toolName.trim()
            : "";
      if (rawItem.toolName !== undefined && !toolName) return undefined;
      const toolCallId =
        rawItem.toolCallId === undefined
          ? undefined
          : typeof rawItem.toolCallId === "string"
            ? rawItem.toolCallId.trim()
            : "";
      if (rawItem.toolCallId !== undefined && !toolCallId) return undefined;
      conversationHistory.push({
        role: rawItem.role as "user" | "assistant" | "tool",
        text: rawItem.text,
        ...(toolName !== undefined ? { toolName } : {}),
        ...(toolCallId !== undefined ? { toolCallId } : {}),
        ...(rawItem.isError !== undefined ? { isError: rawItem.isError } : {})
      });
    }
  }
  return {
    schemaVersion: 1,
    capturedAt: value.capturedAt,
    systemPrompt: value.systemPrompt,
    runtimeContext: {
      kind: value.runtimeContext.kind,
      text: value.runtimeContext.text
    },
    tools,
    ...(conversationHistory !== undefined ? { conversationHistory } : {})
  };
}

export function cloneEvaluationSnapshot(
  snapshot: ChatMessage["evaluationSnapshot"]
): ChatMessage["evaluationSnapshot"] | undefined {
  if (!snapshot) return undefined;
  try {
    return parseAgentEvaluationSnapshot(cloneJsonValue(toRaw(snapshot)));
  } catch {
    return undefined;
  }
}

export function cloneMessage(message: ChatMessage): ChatMessage {
  message = unwrapMessageValue(message);
  const evaluationSnapshot = cloneEvaluationSnapshot(
    message.evaluationSnapshot
  );
  const { evaluationSnapshot: _ignored, ...rest } = message;
  return {
    ...rest,
    ...(evaluationSnapshot ? { evaluationSnapshot } : {}),
    ...(message.retry ? { retry: { ...message.retry } } : {}),
    ...(message.contextCompactions
      ? {
          contextCompactions: message.contextCompactions.map((item) =>
            cloneJsonRecord(item)
          )
        }
      : {}),
    ...(message.attachments
      ? {
          attachments: message.attachments.map((attachment) => ({
            ...attachment
          }))
        }
      : {}),
    ...(message.tools
      ? { tools: message.tools.map((tool) => ({ ...tool })) }
      : {}),
    ...(message.toolCalls
      ? { toolCalls: message.toolCalls.map((toolCall) => ({ ...toolCall })) }
      : {}),
    ...(message.processingSteps
      ? {
          processingSteps: message.processingSteps.map((step) =>
            step.type === "user_note" && step.attachments
              ? {
                  ...step,
                  attachments: step.attachments.map((item) => ({ ...item }))
                }
              : { ...step }
          )
        }
      : {}),
    ...(message.subagentRuns
      ? {
          subagentRuns: message.subagentRuns.map(cloneSubagentRun)
        }
      : {}),
    ...(message.subagentDraws
      ? {
          subagentDraws: toRaw(message.subagentDraws).map((draw) => ({
            ...toRaw(draw),
            ...(draw.batchTask
              ? {
                  batchTask: {
                    ...draw.batchTask,
                    dependsOn: [...draw.batchTask.dependsOn]
                  }
                }
              : {})
          }))
        }
      : {}),
    ...(message.editProposals
      ? { editProposals: message.editProposals.map(cloneEditProposal) }
      : {}),
    ...(message.proposalOutcomes
      ? {
          proposalOutcomes: message.proposalOutcomes.map((outcome) => ({
            ...outcome
          }))
        }
      : {})
  };
}

export function cloneMessageForPersistence(message: ChatMessage): ChatMessage {
  const cloned = cloneMessage(message);
  delete cloned.connecting;
  delete cloned.modelTurnStartedAt;
  // Durable conversation history is an observation log. `streaming` only
  // exists in the live UI; restore already treats it as stopped.
  if (cloned.status === "streaming") {
    cloned.status = "stopped";
  }
  return cloned;
}
