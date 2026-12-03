import {
  SHORT_DEFAULT_PLOT_STAGE_IDS,
  createShortWorkspaceContentRevision,
  resolveShortWorkspaceAgentIdForStage
} from "./renderer-primitives";
export {
  DEFAULT_SHORT_AGENT_WELCOME_SHORTCUTS,
  DEFAULT_SHORT_WORKSPACE_AGENT_PROFILES,
  DEFAULT_SHORT_WORKSPACE_AGENT_SETTINGS,
  SHORT_DEFAULT_PLOT_STAGE_IDS,
  createShortWorkspaceContentRevision,
  resolveShortWorkspaceAgentIdForStage
} from "./renderer-primitives";
import { ShortAgentReadAccessSchema } from "./short-agent-read-access";
export * from "./short-agent-read-access";
import { z } from "zod";
import {
  CreativePlotStageIdSchema,
  CreativePlotStagesSchema,
  type CreativePlotStageId
} from "./catalog";
import { EnvelopeBaseSchema } from "./envelope";
import {
  DraftSectionIdSchema,
  DraftSectionTitleSchema,
  SHORT_WORKSPACE_FILE_MAX_CHARACTERS
} from "./expert-draft";
import {
  ScriptWorkspaceAgentProfileSchema,
  ScriptWorkspaceAgentSettingsInputSchema,
  ScriptWorkspaceAgentSettingsSchema
} from "./script-agent-settings";
import {
  ScriptWorkspaceAgentIdSchema,
  ScriptWorkspaceSnapshotSchema,
  WorkspaceTypeSchema
} from "./script-workspace";
import { DEFAULT_SHORT_SYSTEM_PROMPT } from "./writing-agent-prompts";
import { WRITING_CONTEXT_MAX_CHARACTERS } from "./writing-context";

export { DEFAULT_SHORT_SYSTEM_PROMPT } from "./writing-agent-prompts";

export const SHORT_WORKSPACE_STAGE_IDS = [
  "character_design",
  "worldbuilding",
  "plot_design",
  "intro_design",
  "plot_refine",
  "narrative_perspective",
  "outline",
  "draft"
] as const;

const ShortDefaultPlotStageIdSchema = CreativePlotStageIdSchema;
const ShortDefaultPlotStageIdsSchema = z
  .array(ShortDefaultPlotStageIdSchema)
  .min(1)
  .max(32)
  .refine((ids) => new Set(ids).size === ids.length, {
    message: "Default short plot stage ids must be unique."
  });

/** Physical text stages. `draft` is a virtual directory route. */
export const SHORT_WORKSPACE_TEXT_STAGE_IDS = [
  "character_design",
  "worldbuilding",
  "plot_design",
  "intro_design",
  "plot_refine",
  "narrative_perspective",
  "outline"
] as const;

export const ShortWorkspaceStageIdSchema = z.union([
  z.literal("character_design"),
  z.literal("draft"),
  CreativePlotStageIdSchema
]);
export type ShortWorkspaceStageId =
  "character_design" | "draft" | CreativePlotStageId;
const ShortWorkspaceTextStageIdSchema = z.union([
  z.literal("character_design"),
  CreativePlotStageIdSchema
]);

export const SHORT_WORKSPACE_AGENT_IDS = ["short"] as const;

/**
 * Historical short-agent ids remain stable conversation lanes only. They are
 * accepted at persistence boundaries and must never be exposed as live parent
 * agent identities again.
 */
const SHORT_WORKSPACE_CONVERSATION_LANE_IDS = [
  "character_design",
  "plot_design",
  "expert_draft_coordinator"
] as const;
const ShortWorkspaceConversationLaneIdSchema = z.enum(
  SHORT_WORKSPACE_CONVERSATION_LANE_IDS
);
type ShortWorkspaceConversationLaneId = z.infer<
  typeof ShortWorkspaceConversationLaneIdSchema
>;

export const ShortWorkspaceAgentIdSchema = z.enum(SHORT_WORKSPACE_AGENT_IDS);
export type ShortWorkspaceAgentId = z.infer<typeof ShortWorkspaceAgentIdSchema>;

export function resolveShortWorkspaceConversationLaneIdForStage(
  stageId: ShortWorkspaceStageId
): ShortWorkspaceConversationLaneId {
  if (stageId === "character_design") return "character_design";
  if (stageId === "draft") return "expert_draft_coordinator";
  return "plot_design";
}

/** Provisional section ids allocated in-run before catalog create lands. */
export const PROVISIONAL_EXPERT_DRAFT_SECTION_ID_PREFIX = "pending:section:";

export function isProvisionalExpertDraftSectionId(sectionId: string): boolean {
  return sectionId.startsWith(PROVISIONAL_EXPERT_DRAFT_SECTION_ID_PREFIX);
}

export function plotStructureCreationStageId(
  proposalId: string,
  provisionalStageId: string
): string {
  const proposalRevision = createShortWorkspaceContentRevision(proposalId);
  const safeProposalId = proposalId.replace(/[^A-Za-z0-9._:-]/gu, "-");
  return `plot-stage-agent:${proposalRevision}:${safeProposalId.slice(0, 20)}:${safeProposalId.slice(-20)}:${provisionalStageId.slice(-24)}`;
}

/**
 * Directory/structure revision for expert draft. Must NOT include body or
 * character-state content hashes — otherwise same-run content writes falsely
 * invalidate pending section-creation proposals.
 */
export function createExpertDraftDirectoryRevision(
  sections: ReadonlyArray<{
    id: string;
    title: string;
    wordCountRequirement: string;
  }>
): string {
  return createShortWorkspaceContentRevision(
    sections
      .map(
        (section) =>
          `${section.id}\u0000${section.title}\u0000${section.wordCountRequirement}`
      )
      .join("\u0001")
  );
}

export const DEFAULT_SHORT_WORKSPACE_AGENT_SYSTEM_PROMPTS: Record<
  ShortWorkspaceAgentId,
  string
> = {
  short: DEFAULT_SHORT_SYSTEM_PROMPT
};

const ShortSystemPromptSchema = z
  .string()
  .min(1)
  .max(200_000)
  .refine((value) => value.trim().length > 0, {
    message: "System prompt must contain non-whitespace text."
  });

export const ShortWorkspaceStageSnapshotSchema = z
  .object({
    stageId: ShortWorkspaceTextStageIdSchema,
    title: z.string().trim().min(1).max(240),
    content: z.string().max(SHORT_WORKSPACE_FILE_MAX_CHARACTERS),
    revision: z.string().regex(/^v1:\d+:[0-9a-f]{8}$/),
    truncated: z.boolean().optional(),
    originalLength: z
      .number()
      .int()
      .nonnegative()
      .max(SHORT_WORKSPACE_FILE_MAX_CHARACTERS)
      .optional()
  })
  .superRefine((value, context) => {
    if (
      value.truncated === true &&
      (value.originalLength === undefined ||
        value.originalLength <= value.content.length)
    ) {
      context.addIssue({
        code: "custom",
        path: ["originalLength"],
        message:
          "A truncated stage must report an originalLength larger than content."
      });
    }
    if (value.truncated !== true && value.originalLength !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["originalLength"],
        message: "An untruncated stage must omit originalLength."
      });
    }
  });

export const ShortCharacterItemSnapshotSchema = z
  .object({
    id: z.string().trim().min(1).max(512),
    title: z.string().trim().min(1).max(256),
    order: z.number().int().positive(),
    content: z.string().max(SHORT_WORKSPACE_FILE_MAX_CHARACTERS),
    revision: z.string().regex(/^v1:\d+:[0-9a-f]{8}$/),
    truncated: z.boolean().optional(),
    originalLength: z
      .number()
      .int()
      .nonnegative()
      .max(SHORT_WORKSPACE_FILE_MAX_CHARACTERS)
      .optional()
  })
  .superRefine((value, context) => {
    if (
      value.truncated === true &&
      (value.originalLength === undefined ||
        value.originalLength <= value.content.length)
    ) {
      context.addIssue({
        code: "custom",
        path: ["originalLength"],
        message: "A truncated character item must report its original length."
      });
    }
    if (value.truncated !== true && value.originalLength !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["originalLength"],
        message: "An untruncated character item must omit originalLength."
      });
    }
  });

const ShortCharacterStructureSnapshotSchema = z.discriminatedUnion("format", [
  z.object({ format: z.literal("text") }),
  z.object({
    format: z.literal("list"),
    items: z.array(ShortCharacterItemSnapshotSchema).max(4_096)
  })
]);

export const ExpertDraftFileSnapshotSchema = z.object({
  documentId: z.string().trim().min(1).max(4_096),
  // Character-state titles append a suffix to a valid 240-character section
  // title, so file snapshots follow CatalogDocument's 256-character limit.
  title: z.string().trim().min(1).max(256),
  content: z.string().max(SHORT_WORKSPACE_FILE_MAX_CHARACTERS),
  revision: z.string().regex(/^v1:\d+:[0-9a-f]{8}$/)
});

const ExpertDraftSectionSnapshotSchema = z
  .object({
    id: DraftSectionIdSchema,
    title: DraftSectionTitleSchema,
    wordCountRequirement: z.string().max(1_000),
    body: ExpertDraftFileSnapshotSchema,
    characterState: ExpertDraftFileSnapshotSchema
  })
  .superRefine((value, context) => {
    if (value.body.documentId === value.characterState.documentId) {
      context.addIssue({
        code: "custom",
        path: ["characterState", "documentId"],
        message:
          "Expert draft body and character state must use distinct files."
      });
    }
  });
export type ExpertDraftSectionSnapshot = z.infer<
  typeof ExpertDraftSectionSnapshotSchema
>;

const ExpertDraftDirectorySnapshotSchema = z
  .object({
    id: z.literal("draft"),
    title: z.string().trim().min(1).max(240),
    revision: z.string().regex(/^v1:\d+:[0-9a-f]{8}$/),
    sections: z.array(ExpertDraftSectionSnapshotSchema).min(1).max(100)
  })
  .superRefine((value, context) => {
    const sectionIds = value.sections.map((section) => section.id);
    sectionIds.forEach((sectionId, index) => {
      if (sectionIds.indexOf(sectionId) !== index) {
        context.addIssue({
          code: "custom",
          path: ["sections", index, "id"],
          message: `Duplicate expert draft section id: ${sectionId}`
        });
      }
    });

    const documentIds = value.sections.flatMap((section) => [
      section.body.documentId,
      section.characterState.documentId
    ]);
    documentIds.forEach((documentId, index) => {
      if (documentIds.indexOf(documentId) !== index) {
        const sectionIndex = Math.floor(index / 2);
        const fileField = index % 2 === 0 ? "body" : "characterState";
        context.addIssue({
          code: "custom",
          path: ["sections", sectionIndex, fileField, "documentId"],
          message: `Duplicate expert draft document id: ${documentId}`
        });
      }
    });
  });

const ShortWorkspaceSnapshotAgentIdSchema = z
  .union([ShortWorkspaceAgentIdSchema, ShortWorkspaceConversationLaneIdSchema])
  .transform(() => "short" as const);

export const ShortWorkspaceSnapshotSchema = z
  .object({
    id: z.string().trim().min(1).max(240),
    title: z.string().trim().min(1).max(240),
    categories: z.array(z.string().trim().min(1).max(120)).max(16),
    activeStageId: ShortWorkspaceStageIdSchema,
    activeAgentId: ShortWorkspaceSnapshotAgentIdSchema.optional(),
    activeSectionId: z.string().trim().min(1).max(120).optional(),
    readSource: z.literal("core").optional(),
    agentsMd: z.string().max(WRITING_CONTEXT_MAX_CHARACTERS).optional(),
    plotStages: CreativePlotStagesSchema,
    characterStructure: ShortCharacterStructureSnapshotSchema.default({
      format: "text"
    }),
    expertDraft: ExpertDraftDirectorySnapshotSchema,
    stages: z.array(ShortWorkspaceStageSnapshotSchema).min(2).max(33)
  })
  .superRefine((value, context) => {
    const stageIds = value.stages.map((stage) => stage.stageId);
    stageIds.forEach((stageId, index) => {
      if (stageIds.indexOf(stageId) !== index) {
        context.addIssue({
          code: "custom",
          path: ["stages", index, "stageId"],
          message: `Duplicate workspace stage snapshot: ${stageId}`
        });
      }
    });
    const expectedStageIds = [
      "character_design",
      ...value.plotStages.map((stage) => stage.id)
    ];
    if (
      expectedStageIds.length !== stageIds.length ||
      expectedStageIds.some((stageId, index) => stageIds[index] !== stageId)
    ) {
      context.addIssue({
        code: "custom",
        path: ["stages"],
        message:
          "Workspace text stages must contain character design followed by configured plot stages."
      });
    }
    if (
      value.activeStageId !== "draft" &&
      !stageIds.includes(value.activeStageId)
    ) {
      context.addIssue({
        code: "custom",
        path: ["activeStageId"],
        message: "Active stage must be present in the workspace snapshot."
      });
    }

    if (value.activeStageId !== "draft") {
      const defaultAgentId = resolveShortWorkspaceAgentIdForStage(
        value.activeStageId
      );
      if (
        value.activeAgentId !== undefined &&
        value.activeAgentId !== defaultAgentId
      ) {
        context.addIssue({
          code: "custom",
          path: ["activeAgentId"],
          message: `Stage ${value.activeStageId} must use its default agent ${defaultAgentId}.`
        });
      }
      if (value.activeSectionId !== undefined) {
        context.addIssue({
          code: "custom",
          path: ["activeSectionId"],
          message: "Only the draft stage may target a section."
        });
      }
      return;
    }

    if (value.activeAgentId !== undefined && value.activeAgentId !== "short") {
      context.addIssue({
        code: "custom",
        path: ["activeAgentId"],
        message: "The draft stage must use the unified short agent."
      });
      return;
    }

    if (value.activeSectionId === undefined) return;

    const sectionExists = value.expertDraft.sections.some(
      (section) => section.id === value.activeSectionId
    );
    if (!sectionExists) {
      context.addIssue({
        code: "custom",
        path: ["activeSectionId"],
        message: `Unknown expert draft section: ${value.activeSectionId}`
      });
    }
  });
export type ShortWorkspaceSnapshot = z.infer<
  typeof ShortWorkspaceSnapshotSchema
>;

const SHORT_AGENT_WELCOME_SHORTCUT_MAX_LENGTH = 120;

const ShortAgentWelcomeShortcutsSchema = z.tuple([
  z.string().trim().min(1).max(SHORT_AGENT_WELCOME_SHORTCUT_MAX_LENGTH),
  z.string().trim().min(1).max(SHORT_AGENT_WELCOME_SHORTCUT_MAX_LENGTH),
  z.string().trim().min(1).max(SHORT_AGENT_WELCOME_SHORTCUT_MAX_LENGTH)
]);
export type ShortAgentWelcomeShortcuts = z.infer<
  typeof ShortAgentWelcomeShortcutsSchema
>;

export const ShortWorkspaceAgentProfileSchema = z.object({
  id: ShortWorkspaceAgentIdSchema,
  label: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(1_000),
  systemPrompt: ShortSystemPromptSchema,
  welcomeShortcuts: ShortAgentWelcomeShortcutsSchema,
  readAccess: ShortAgentReadAccessSchema
});
export type ShortWorkspaceAgentProfile = z.infer<
  typeof ShortWorkspaceAgentProfileSchema
>;

function validateCompleteAgentSet(
  agents: readonly { id: ShortWorkspaceAgentId }[],
  context: z.core.$RefinementCtx<unknown>
): void {
  const ids = agents.map((agent) => agent.id);
  ids.forEach((id, index) => {
    if (ids.indexOf(id) !== index) {
      context.addIssue({
        code: "custom",
        path: ["agents", index, "id"],
        message: `Duplicate workspace agent profile: ${id}`
      });
    }
  });
}

export const ShortWorkspaceAgentSettingsSchema = z
  .object({
    workspaceType: z.literal("short"),
    defaultPlotStageIds: ShortDefaultPlotStageIdsSchema.default([
      ...SHORT_DEFAULT_PLOT_STAGE_IDS
    ]),
    agents: z
      .array(ShortWorkspaceAgentProfileSchema)
      .length(SHORT_WORKSPACE_AGENT_IDS.length)
  })
  .superRefine((value, context) =>
    validateCompleteAgentSet(value.agents, context)
  );
export type ShortWorkspaceAgentSettings = z.infer<
  typeof ShortWorkspaceAgentSettingsSchema
>;

const ShortWorkspaceAgentSettingsInputAgentSchema = z.object({
  id: ShortWorkspaceAgentIdSchema,
  systemPrompt: ShortSystemPromptSchema,
  welcomeShortcuts: ShortAgentWelcomeShortcutsSchema,
  readAccess: ShortAgentReadAccessSchema
});

export const ShortWorkspaceAgentSettingsInputSchema = z
  .object({
    workspaceType: z.literal("short"),
    defaultPlotStageIds: ShortDefaultPlotStageIdsSchema.default([
      ...SHORT_DEFAULT_PLOT_STAGE_IDS
    ]),
    baseDefaultPlotStageIds: ShortDefaultPlotStageIdsSchema.optional(),
    agents: z
      .array(ShortWorkspaceAgentSettingsInputAgentSchema)
      .length(SHORT_WORKSPACE_AGENT_IDS.length),
    baseAgents: z
      .array(ShortWorkspaceAgentSettingsInputAgentSchema)
      .length(SHORT_WORKSPACE_AGENT_IDS.length)
      .optional()
  })
  .superRefine((value, context) => {
    validateCompleteAgentSet(value.agents, context);
    if (value.baseAgents) validateCompleteAgentSet(value.baseAgents, context);
  });
export type ShortWorkspaceAgentSettingsInput = z.infer<
  typeof ShortWorkspaceAgentSettingsInputSchema
>;

/** Shared unions for callers that handle both isolated creative workspaces. */
export const WorkspaceAgentIdSchema = z.union([
  ShortWorkspaceAgentIdSchema,
  ScriptWorkspaceAgentIdSchema
]);
export type WorkspaceAgentId = z.infer<typeof WorkspaceAgentIdSchema>;

export const WorkspaceAgentProfileSchema = z.union([
  ShortWorkspaceAgentProfileSchema,
  ScriptWorkspaceAgentProfileSchema
]);
export type WorkspaceAgentProfile = z.infer<typeof WorkspaceAgentProfileSchema>;

export const CreativeWorkspaceSnapshotSchema = z.union([
  ShortWorkspaceSnapshotSchema,
  ScriptWorkspaceSnapshotSchema
]);

export const WorkspaceAgentSettingsSchema = z.discriminatedUnion(
  "workspaceType",
  [ShortWorkspaceAgentSettingsSchema, ScriptWorkspaceAgentSettingsSchema]
);
export type WorkspaceAgentSettings = z.infer<
  typeof WorkspaceAgentSettingsSchema
>;

export const WorkspaceAgentSettingsInputSchema = z.discriminatedUnion(
  "workspaceType",
  [
    ShortWorkspaceAgentSettingsInputSchema,
    ScriptWorkspaceAgentSettingsInputSchema
  ]
);
export type WorkspaceAgentSettingsInput = z.infer<
  typeof WorkspaceAgentSettingsInputSchema
>;

export const WorkspaceAgentsListCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("workspaceAgents.list"),
    payload: z.object({ workspaceType: WorkspaceTypeSchema })
  });

export const WorkspaceAgentsSaveCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("workspaceAgents.save"),
    payload: WorkspaceAgentSettingsInputSchema
  });

export const WorkspaceAgentsResetCommandEnvelopeSchema =
  EnvelopeBaseSchema.extend({
    type: z.literal("workspaceAgents.reset"),
    payload: z.discriminatedUnion("workspaceType", [
      z.object({
        workspaceType: z.literal("short"),
        agentId: ShortWorkspaceAgentIdSchema.optional()
      }),
      z.object({
        workspaceType: z.literal("script"),
        agentId: ScriptWorkspaceAgentIdSchema.optional()
      })
    ])
  });
