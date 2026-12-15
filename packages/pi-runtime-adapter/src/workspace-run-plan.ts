import {
  fauxAssistantMessage,
  fauxText,
  fauxThinking
} from "@earendil-works/pi-ai";
import type { AgentTurnRetryPolicyOptions } from "./agent-turn-retry";
import { assertConversationPromptBudget } from "@deepwrite/contracts";
import { conversationAgentKey } from "./conversation-agent-rebuild";
import { buildLocalThinking, buildLocalWritingResponse } from "./faux-local";
import type { AgentRunPlan } from "./kernel/run-plan";
import { libraryManagementParentPrompt } from "./library-management-runtime";
import { teamManagementParentPrompt } from "./team-management-runtime";
import { dwPresetParentPrompt } from "./prompts-dw-preset";
import { resolvePortableToolSchemaProfile } from "./portable-tool-schema";
import { buildLongRuntimeToolBoundary } from "./prompts-long";
import { assembleSystemPromptForCache } from "./prompt-cache-prefix";
import { buildEffectiveSystemPromptParts } from "./prompts-system";
import {
  buildFollowUpRawUserMessageContent,
  buildLongFollowUpTurnUserMessageContent,
  buildMysteryFollowUpTurnUserMessageContent,
  buildRawUserMessage,
  buildRuntimeUserMessageContent,
  longAgentRefreshesDesignContextOnLaterTurns
} from "./prompts";
import { buildRunTools } from "./run-tools";
import type { AgentRunInput } from "./runtime-types";
import type { AgentToolExecutionHooks } from "./subagent-runtime";
import { workspaceContextPolicy } from "./workspace-context-policy";

export interface WorkspaceRunPlanOptions {
  /** Overrides the localized ground rules; normally omitted. */
  basePrompt?: string;
  toolExecutionHooks: AgentToolExecutionHooks;
  retryPolicy?: AgentTurnRetryPolicyOptions;
  subagentTimeoutMs?: number;
}

/**
 * Assembles creation-space and library runs that arrive through
 * `session.prompt`. "更多功能" agents, chat included, use `planExtrasRun`.
 */
export function planWorkspaceRun(
  input: AgentRunInput,
  options: WorkspaceRunPlanOptions
): AgentRunPlan {
  const shortWorkspace = input.workspaceContext?.shortWorkspace;
  const scriptWorkspace = input.workspaceContext?.scriptWorkspace;
  const academicWorkspace = input.workspaceContext?.academicWorkspace;
  const contextPolicy = workspaceContextPolicy(input);
  const portableToolSchemaProfile = resolvePortableToolSchemaProfile(
    input.workspaceContext
  );
  return {
    target: input,
    eventSource: input,
    agentKey: conversationAgentKey(input),
    portableToolSchemaProfile,
    pausesForWriteApproval: input.writeApprovalMode !== "auto-approve",
    assertModelBudget: () =>
      assertConversationPromptBudget(
        { message: input.prompt, attachments: input.attachments },
        input.contextCompactionSettings?.budgetTokens
      ),
    fauxResponses: (thinkingLevel) => [
      fauxAssistantMessage(
        thinkingLevel === "off"
          ? [fauxText(buildLocalWritingResponse(input))]
          : [
              fauxThinking(buildLocalThinking(input)),
              fauxText(buildLocalWritingResponse(input))
            ]
      )
    ],
    build: (context) => {
      const tools = buildRunTools(input, {
        model: context.model,
        thinkingLevel: context.thinkingLevel,
        streamFn: context.spawnStreamFn,
        parentRuntime: context.runtime,
        parentSignal: context.parentSignal,
        ...(context.evaluationMode !== undefined
          ? { evaluationMode: context.evaluationMode }
          : {}),
        requestUserInput: context.requestUserInput,
        portableToolSchemaProfile,
        toolExecutionHooks: options.toolExecutionHooks,
        ...(options.retryPolicy ? { retryPolicy: options.retryPolicy } : {}),
        ...(options.subagentTimeoutMs === undefined
          ? {}
          : { subagentTimeoutMs: options.subagentTimeoutMs }),
        getParentMessages: context.getParentMessages,
        onContextCompacted: context.onContextCompacted,
        onWriteApprovalSettled: context.onWriteApprovalSettled
      });
      const toolNames = tools.map((tool) => tool.name);
      const { staticPrefix, dynamicSuffix } = buildEffectiveSystemPromptParts(
        options.basePrompt,
        input,
        toolNames
      );
      const assembled = assembleSystemPromptForCache({
        staticSections: [
          staticPrefix,
          toolNames.includes("spawn_subagent") ? input.teamUsagePrompt : "",
          libraryManagementParentPrompt(input),
          teamManagementParentPrompt(input),
          dwPresetParentPrompt(input, toolNames),
          input.longAgentProfile && input.workspaceContext?.longWorkspace
            ? buildLongRuntimeToolBoundary(tools, input.promptLocale)
            : ""
        ],
        dynamicSections: [dynamicSuffix]
      });
      return {
        systemPrompt: assembled.full,
        tools
      };
    },
    ...(contextPolicy ? { contextPolicy } : {}),
    rawUserMessageContent: () => buildRawUserMessage(input).content,
    // Writing runs refresh navigation and AGENTS.md in the system prompt.
    userMessageContent: (firstTurn) =>
      firstTurn ||
      (input.agentProfile && shortWorkspace) ||
      (input.scriptAgentProfile && scriptWorkspace) ||
      (input.academicAgentProfile && academicWorkspace)
        ? buildRuntimeUserMessageContent(input)
        : longAgentRefreshesDesignContextOnLaterTurns(
              input.longAgentProfile?.id
            ) && input.workspaceContext?.longWorkspace
          ? buildLongFollowUpTurnUserMessageContent(input)
          : input.mysteryAgentProfile &&
              input.workspaceContext?.mysteryWorkspace
            ? buildMysteryFollowUpTurnUserMessageContent(input)
            : buildFollowUpRawUserMessageContent(input)
  };
}
