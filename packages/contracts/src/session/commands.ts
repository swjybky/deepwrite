import { LibraryManagementRuntimeContextSchema } from "../library-management";
import { TeamManagementRuntimeContextSchema } from "../agent-team-management";
import { PresetManagementRuntimeContextSchema } from "../dw-preset-management";
import { z } from "zod";
import {
  ShortAgentSubagentDefinitionsSchema,
  subagentCustomModelIds
} from "../agent-team";
import { EnvelopeBaseSchema } from "../envelope";
import {
  ExternalAgentRuntimeSchema,
  ExternalAgentSelectionSchema
} from "./external-agent";
import { PromptLocaleSchema } from "../prompt-locale";
import { WeMediaAgentProfileSchema } from "../wemedia-agent-settings";
import { AcademicAgentProfileSchema } from "../academic-agent-settings";
import { LibraryAgentProfileSchema } from "../library-agent";
import {
  LongAgentProfileSchema,
  resolveLongAgentIdForRoot
} from "../long-workspace";
import { MysteryAgentProfileSchema } from "../mystery";
import {
  AgentProviderRuntimeConfigSchema,
  TemperatureSchema,
  ThinkingLevelSchema
} from "../models";
import { ScriptWorkspaceAgentProfileSchema } from "../script-agent-settings";
import { WebSearchRuntimeConfigSchema } from "../web-search/settings";
import { resolveScriptWorkspaceAgentIdForStage } from "../script-workspace";
import {
  ShortWorkspaceAgentProfileSchema,
  resolveShortWorkspaceAgentIdForStage
} from "../workspace";
import { UserPromptAttachmentsSchema } from "./attachments";
import { ProposalSettlementsSchema } from "./proposal-settlements";
import { SESSION_PROMPT_MAX_MESSAGE_LENGTH } from "./prompt-limits";
import {
  ContextCompactionRequestSchema,
  ContextCompactionRunSettingsSchema,
  ConversationCheckpointSchema
} from "./context-compaction-state";
import {
  SessionUserInputResponsePayloadSchema,
  type SessionUserInputResponsePayload
} from "./user-input";
import {
  AgentRuntimeRefSchema,
  AgentTeamRunModeSchema,
  AgentWriteApprovalModeSchema,
  WorkspaceRuntimeContextSchema
} from "./runtime";

import {
  SESSION_CONVERSATION_HISTORY_MAX_MESSAGES,
  SESSION_CONVERSATION_HISTORY_MAX_MESSAGE_LENGTH,
  SESSION_CONVERSATION_HISTORY_MAX_CONTENT_LENGTH
} from "./history-limits";
export * from "./history-limits";

const SessionConversationHistoryMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z
    .string()
    .min(1)
    .max(SESSION_CONVERSATION_HISTORY_MAX_MESSAGE_LENGTH)
    .refine((value) => value.trim().length > 0, {
      message: "Conversation history messages cannot be blank."
    }),
  createdAt: z.string().datetime(),
  /** The run that produced (assistant) or answered (user) this message. */
  runId: z.string().min(1).max(200).optional()
});
export type SessionConversationHistoryMessage = z.infer<
  typeof SessionConversationHistoryMessageSchema
>;

export const SessionConversationHistorySchema = z
  .array(SessionConversationHistoryMessageSchema)
  .max(SESSION_CONVERSATION_HISTORY_MAX_MESSAGES)
  .superRefine((messages, context) => {
    const contentLength = messages.reduce(
      (total, message) => total + message.content.length,
      0
    );
    if (contentLength > SESSION_CONVERSATION_HISTORY_MAX_CONTENT_LENGTH) {
      context.addIssue({
        code: "custom",
        message: "Conversation history exceeds the total content limit."
      });
    }
  });

export const SessionPromptCommandPayloadSchema = z
  .object({
    sessionId: z.string().min(1),
    message: z.string().trim().min(1).max(SESSION_PROMPT_MAX_MESSAGE_LENGTH),
    conversationHistory: SessionConversationHistorySchema.optional(),
    conversationHistoryMode: z.literal("replace").optional(),
    /** Summary of turns older than `conversationHistory`, if any. */
    conversationCheckpoint: ConversationCheckpointSchema.optional(),
    /** Compact the conversation context before this reply. */
    contextCompaction: ContextCompactionRequestSchema.optional(),
    attachments: UserPromptAttachmentsSchema.optional(),
    modelId: z.string().min(1).max(120).optional(),
    externalAgent: ExternalAgentSelectionSchema.optional(),
    thinkingLevel: ThinkingLevelSchema.optional(),
    temperature: TemperatureSchema.optional(),
    writeApprovalMode: AgentWriteApprovalModeSchema.optional(),
    /** Outcomes of earlier write proposals, reported once with the next turn. */
    proposalSettlements: ProposalSettlementsSchema.optional(),
    agentTeamMode: AgentTeamRunModeSchema.optional(),
    /** One writing turn from a mapped directory, with no shared management tools. */
    virtualDirectoryBookId: z.string().min(1).optional(),
    /** The user's switch for this run; Main still checks the search settings. */
    webSearchEnabled: z.boolean().optional(),
    workspaceContext: WorkspaceRuntimeContextSchema.optional()
  })
  .superRefine((value, context) => {
    if (
      value.externalAgent &&
      !value.workspaceContext?.shortWorkspace &&
      !value.workspaceContext?.scriptWorkspace &&
      !value.workspaceContext?.longWorkspace &&
      !value.workspaceContext?.wemediaWorkspace &&
      !value.workspaceContext?.academicWorkspace &&
      !value.workspaceContext?.mysteryWorkspace
    ) {
      context.addIssue({
        code: "custom",
        path: ["externalAgent"],
        message:
          "An external agent requires a short, script, wemedia, academic, mystery, or long workspace."
      });
    }
    if (
      value.agentTeamMode !== undefined &&
      !value.workspaceContext?.shortWorkspace &&
      !value.workspaceContext?.scriptWorkspace &&
      !value.workspaceContext?.longWorkspace &&
      !value.workspaceContext?.wemediaWorkspace &&
      !value.workspaceContext?.academicWorkspace &&
      !value.workspaceContext?.mysteryWorkspace
    ) {
      context.addIssue({
        code: "custom",
        path: ["agentTeamMode"],
        message:
          "Agent team mode requires a short, script, long, wemedia, academic or mystery workspace."
      });
    }
  });
export type SessionPromptCommandPayload = z.infer<
  typeof SessionPromptCommandPayloadSchema
>;

export const SessionPromptAcceptedPayloadSchema = z.object({
  sessionId: z.string().min(1),
  runId: z.string().min(1),
  acceptedAt: z.string().datetime(),
  runtime: AgentRuntimeRefSchema
});
export type SessionPromptAcceptedPayload = z.infer<
  typeof SessionPromptAcceptedPayloadSchema
>;

export const SessionPromptCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("session.prompt"),
  payload: SessionPromptCommandPayloadSchema
}).superRefine((value, context) => {
  if (value.context.sessionId !== value.payload.sessionId) {
    context.addIssue({
      code: "custom",
      path: ["context", "sessionId"],
      message: "Envelope sessionId must match session.prompt payload."
    });
  }
  const activeResourceId = value.payload.workspaceContext?.activeResource?.id;
  if (activeResourceId && value.context.resourceId !== activeResourceId) {
    context.addIssue({
      code: "custom",
      path: ["context", "resourceId"],
      message: "Envelope resourceId must match the active resource snapshot."
    });
  }
});

const SessionAbortCommandPayloadSchema = z.object({
  sessionId: z.string().min(1),
  runId: z.string().min(1)
});
export type SessionAbortCommandPayload = z.infer<
  typeof SessionAbortCommandPayloadSchema
>;

export const SessionAbortAcceptedPayloadSchema =
  SessionAbortCommandPayloadSchema.extend({
    abortedAt: z.string().datetime(),
    pendingRemoteConfirmation: z.literal(true).optional()
  });
export type SessionAbortAcceptedPayload = z.infer<
  typeof SessionAbortAcceptedPayloadSchema
>;

function validateAbortCommandContext(
  value: {
    context: { sessionId?: string | undefined; runId?: string | undefined };
    payload: SessionAbortCommandPayload;
  },
  context: z.core.$RefinementCtx<unknown>
): void {
  if (value.context.sessionId !== value.payload.sessionId) {
    context.addIssue({
      code: "custom",
      path: ["context", "sessionId"],
      message: "Envelope sessionId must match abort payload."
    });
  }
  if (value.context.runId !== value.payload.runId) {
    context.addIssue({
      code: "custom",
      path: ["context", "runId"],
      message: "Envelope runId must match abort payload."
    });
  }
}

export const SessionAbortCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("session.abort"),
  payload: SessionAbortCommandPayloadSchema
}).superRefine(validateAbortCommandContext);

function validateUserInputResponseCommandContext(
  value: {
    context: { sessionId?: string | undefined; runId?: string | undefined };
    payload: SessionUserInputResponsePayload;
  },
  context: z.core.$RefinementCtx<unknown>
): void {
  if (value.context.sessionId !== value.payload.sessionId) {
    context.addIssue({
      code: "custom",
      path: ["context", "sessionId"],
      message: "Envelope sessionId must match the user-input response."
    });
  }
  if (value.context.runId !== value.payload.runId) {
    context.addIssue({
      code: "custom",
      path: ["context", "runId"],
      message: "Envelope runId must match the user-input response."
    });
  }
}

export const SessionUserInputResponseCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("session.user_input_response"),
    payload: SessionUserInputResponsePayloadSchema
  }).superRefine(validateUserInputResponseCommandContext);

export const AgentPromptCommandPayloadSchema =
  SessionPromptCommandPayloadSchema.extend({
    runtimeConfig: AgentProviderRuntimeConfigSchema.optional(),
    externalAgentRuntime: ExternalAgentRuntimeSchema.optional(),
    /** Main-resolved language of the system prompt; absent means Chinese. */
    promptLocale: PromptLocaleSchema.optional(),
    /**
     * Main-resolved web search settings, including the key. Present only when
     * search is on and configured; the Renderer never sends or sees it.
     */
    webSearch: WebSearchRuntimeConfigSchema.optional(),
    /** Main-resolved folder of the saved 风向标 boards, once there are any. */
    rankRadarRoot: z.string().min(1).optional(),
    agentProfile: ShortWorkspaceAgentProfileSchema.optional(),
    scriptAgentProfile: ScriptWorkspaceAgentProfileSchema.optional(),
    longAgentProfile: LongAgentProfileSchema.optional(),
    wemediaAgentProfile: WeMediaAgentProfileSchema.optional(),
    academicAgentProfile: AcademicAgentProfileSchema.optional(),
    mysteryAgentProfile: MysteryAgentProfileSchema.optional(),
    libraryManagement: LibraryManagementRuntimeContextSchema.optional(),
    teamManagement: TeamManagementRuntimeContextSchema.optional(),
    presetManagement: PresetManagementRuntimeContextSchema.optional(),
    subagentDefinitions: ShortAgentSubagentDefinitionsSchema.optional(),
    /** Main resolves these preferences only for the active writing team. */
    teamUsagePrompt: z.string().trim().min(1).optional(),
    /**
     * Runtime-only map of model config id → resolved provider config for
     * subagents that use `modelMode: "custom"`. Never persisted with teams.
     */
    subagentRuntimeConfigs: z
      .record(z.string().min(1).max(120), AgentProviderRuntimeConfigSchema)
      .optional(),
    /** The enabled team runs independent delegated tasks concurrently. */
    parallelSubagents: z.literal(true).optional(),
    libraryAgentProfile: LibraryAgentProfileSchema.optional(),
    contextCompactionSettings: ContextCompactionRunSettingsSchema.optional(),
    /** Runtime-only config of the summary model when it differs from the run model. */
    compactionRuntimeConfig: AgentProviderRuntimeConfigSchema.optional()
  }).superRefine((value, context) => {
    const shortWorkspace = value.workspaceContext?.shortWorkspace;
    const scriptWorkspace = value.workspaceContext?.scriptWorkspace;
    const longWorkspace = value.workspaceContext?.longWorkspace;
    const wemediaWorkspace = value.workspaceContext?.wemediaWorkspace;
    const academicWorkspace = value.workspaceContext?.academicWorkspace;
    const mysteryWorkspace = value.workspaceContext?.mysteryWorkspace;
    if (
      value.externalAgent?.provider !== value.externalAgentRuntime?.provider ||
      (value.externalAgentRuntime &&
        (value.externalAgentRuntime.workId !==
          (shortWorkspace?.id ??
            scriptWorkspace?.id ??
            wemediaWorkspace?.id ??
            academicWorkspace?.id ??
            mysteryWorkspace?.bookId ??
            longWorkspace?.bookId) ||
          value.runtimeConfig))
    ) {
      context.addIssue({
        code: "custom",
        path: ["externalAgentRuntime"],
        message:
          "External agent runtime must match the active work and cannot use a DeepWrite model."
      });
    }
    if (
      (value.subagentDefinitions !== undefined ||
        value.libraryManagement !== undefined ||
        value.teamManagement !== undefined ||
        value.presetManagement !== undefined) &&
      !(
        (shortWorkspace && value.agentProfile) ||
        (scriptWorkspace && value.scriptAgentProfile) ||
        (longWorkspace && value.longAgentProfile) ||
        (wemediaWorkspace && value.wemediaAgentProfile) ||
        (academicWorkspace && value.academicAgentProfile) ||
        (mysteryWorkspace && value.mysteryAgentProfile)
      )
    ) {
      context.addIssue({
        code: "custom",
        path: ["subagentDefinitions"],
        message:
          "Subagent definitions require a short, script, long, wemedia, academic or mystery workspace and its agent profile."
      });
    }
    for (const [field, management] of [
      ["libraryManagement", value.libraryManagement],
      ["teamManagement", value.teamManagement],
      ["presetManagement", value.presetManagement]
    ] as const) {
      if (!management) continue;
      const scope = management.scope;
      const expectedBookId =
        scope.bookType === "long"
          ? longWorkspace?.bookId
          : scope.bookType === "wemedia"
            ? wemediaWorkspace?.id
            : scope.bookType === "academic"
              ? academicWorkspace?.id
              : scope.bookType === "mystery"
                ? mysteryWorkspace?.bookId
                : scope.bookType === "script"
                  ? scriptWorkspace?.id
                  : shortWorkspace?.id;
      if (expectedBookId !== scope.bookId)
        context.addIssue({
          code: "custom",
          path: [field, "scope"],
          message:
            "Library management must be bound to the active writing work."
        });
    }
    if (
      value.teamUsagePrompt &&
      !value.subagentDefinitions?.some((member) => member.enabled)
    ) {
      context.addIssue({
        code: "custom",
        path: ["teamUsagePrompt"],
        message: "Team usage instructions require an available team member."
      });
    }
    if (value.parallelSubagents && value.subagentDefinitions === undefined) {
      context.addIssue({
        code: "custom",
        path: ["parallelSubagents"],
        message: "Parallel subagents require subagent definitions."
      });
    }
    if (
      value.subagentRuntimeConfigs !== undefined &&
      value.subagentDefinitions === undefined
    ) {
      context.addIssue({
        code: "custom",
        path: ["subagentRuntimeConfigs"],
        message: "Subagent runtime configs require subagent definitions."
      });
    }
    if (value.subagentDefinitions && value.subagentRuntimeConfigs) {
      for (const modelId of subagentCustomModelIds(value.subagentDefinitions)) {
        if (!value.subagentRuntimeConfigs[modelId]) {
          context.addIssue({
            code: "custom",
            path: ["subagentRuntimeConfigs", modelId],
            message: `Missing runtime config for subagent model: ${modelId}`
          });
        }
      }
    }
    if (Boolean(shortWorkspace) !== Boolean(value.agentProfile)) {
      context.addIssue({
        code: "custom",
        path: ["agentProfile"],
        message:
          "Short workspace context and agent profile must be provided together."
      });
    }
    if (shortWorkspace && value.agentProfile) {
      const activeAgentId =
        shortWorkspace.activeAgentId ??
        resolveShortWorkspaceAgentIdForStage(shortWorkspace.activeStageId);
      if (value.agentProfile.id !== activeAgentId) {
        context.addIssue({
          code: "custom",
          path: ["agentProfile", "id"],
          message:
            "Short workspace agent profile must match the active parent agent."
        });
      }
    }
    if (Boolean(scriptWorkspace) !== Boolean(value.scriptAgentProfile)) {
      context.addIssue({
        code: "custom",
        path: ["scriptAgentProfile"],
        message:
          "Script workspace context and agent profile must be provided together."
      });
    }
    if (scriptWorkspace && value.scriptAgentProfile) {
      const activeAgentId =
        scriptWorkspace.activeAgentId ??
        resolveScriptWorkspaceAgentIdForStage(scriptWorkspace.activeStageId);
      if (value.scriptAgentProfile.id !== activeAgentId) {
        context.addIssue({
          code: "custom",
          path: ["scriptAgentProfile", "id"],
          message:
            "Script workspace agent profile must match the active parent agent."
        });
      }
    }
    if (Boolean(longWorkspace) !== Boolean(value.longAgentProfile)) {
      context.addIssue({
        code: "custom",
        path: ["longAgentProfile"],
        message:
          "Long workspace context and agent profile must be provided together."
      });
    }
    if (longWorkspace && value.longAgentProfile) {
      const expectedAgentId =
        longWorkspace.activeAgentId ??
        resolveLongAgentIdForRoot(longWorkspace.activeRoot);
      if (value.longAgentProfile.id !== expectedAgentId) {
        context.addIssue({
          code: "custom",
          path: ["longAgentProfile", "id"],
          message:
            "Long workspace agent profile must match the active long-form agent."
        });
      }
    }
    if (Boolean(wemediaWorkspace) !== Boolean(value.wemediaAgentProfile)) {
      context.addIssue({
        code: "custom",
        path: ["wemediaAgentProfile"],
        message:
          "WeMedia workspace context and agent profile must be provided together."
      });
    }
    if (Boolean(academicWorkspace) !== Boolean(value.academicAgentProfile)) {
      context.addIssue({
        code: "custom",
        path: ["academicAgentProfile"],
        message:
          "Academic workspace context and agent profile must be provided together."
      });
    }
    if (Boolean(mysteryWorkspace) !== Boolean(value.mysteryAgentProfile)) {
      context.addIssue({
        code: "custom",
        path: ["mysteryAgentProfile"],
        message:
          "Mystery workspace context and agent profile must be provided together."
      });
    }
    if (
      mysteryWorkspace &&
      value.mysteryAgentProfile &&
      value.mysteryAgentProfile.id !== mysteryWorkspace.activeAgentId
    ) {
      context.addIssue({
        code: "custom",
        path: ["mysteryAgentProfile", "id"],
        message:
          "Mystery workspace agent profile must match the active mystery agent."
      });
    }
    if (
      Boolean(value.workspaceContext?.libraryWorkspace) !==
      Boolean(value.libraryAgentProfile)
    ) {
      context.addIssue({
        code: "custom",
        path: ["libraryAgentProfile"],
        message:
          "Library workspace context and agent profile must be provided together."
      });
    }
    if (
      value.libraryAgentProfile &&
      value.workspaceContext?.libraryWorkspace?.domain !==
        value.libraryAgentProfile.domain
    ) {
      context.addIssue({
        code: "custom",
        path: ["libraryAgentProfile", "domain"],
        message: "Library agent profile must match the active library domain."
      });
    }
  });
export type AgentPromptCommandPayload = z.infer<
  typeof AgentPromptCommandPayloadSchema
>;

export const AgentPromptCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("agent.prompt"),
  payload: AgentPromptCommandPayloadSchema
}).superRefine((value, context) => {
  if (value.context.sessionId !== value.payload.sessionId) {
    context.addIssue({
      code: "custom",
      path: ["context", "sessionId"],
      message: "Envelope sessionId must match agent.prompt payload."
    });
  }
  const activeResourceId = value.payload.workspaceContext?.activeResource?.id;
  if (activeResourceId && value.context.resourceId !== activeResourceId) {
    context.addIssue({
      code: "custom",
      path: ["context", "resourceId"],
      message: "Envelope resourceId must match the active resource snapshot."
    });
  }
});

export const AgentAbortCommandEnvelopeSchema = EnvelopeBaseSchema.extend({
  type: z.literal("agent.abort"),
  payload: SessionAbortCommandPayloadSchema
}).superRefine(validateAbortCommandContext);

export const AgentUserInputResponseCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("agent.user_input_response"),
    payload: SessionUserInputResponsePayloadSchema
  }).superRefine(validateUserInputResponseCommandContext);
