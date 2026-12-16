import { z } from "zod";
import { WeMediaWorkspaceRuntimeContextSchema } from "../wemedia-workspace";
import { AcademicWorkspaceRuntimeContextSchema } from "../academic-workspace-runtime";
import { MaterialMetadataSchema } from "../material-metadata";
import { MaterialCatalogContextSchema } from "../material-query";
import { SHORT_WORKSPACE_FILE_MAX_CHARACTERS } from "../expert-draft";
import { LongWorkspaceRuntimeContextSchema } from "../long-workspace-runtime/context";
import { MysteryWorkspaceRuntimeContextSchema } from "../mystery";
import { LibraryAgentWorkspaceSnapshotSchema } from "../library-agent";
import { SubagentAuthoringRuntimeContextSchema } from "../subagent-authoring";
import { ScriptWorkspaceSnapshotSchema } from "../script-workspace";
import {
  ShortMaterialKindSchema,
  ShortSkillKindSchema,
  ShortWorkspaceSnapshotSchema
} from "../workspace";

export const AgentWriteApprovalModeSchema = z.enum([
  "request-approval",
  "auto-approve"
]);
export type AgentWriteApprovalMode = z.infer<
  typeof AgentWriteApprovalModeSchema
>;

export const AgentTeamRunModeSchema = z.enum(["normal", "team"]);
export type AgentTeamRunMode = z.infer<typeof AgentTeamRunModeSchema>;

export {
  AgentRuntimeRefSchema,
  type AgentRuntimeRef
} from "./agent-event-identity";

export const ActiveResourceSnapshotSchema = z
  .object({
    id: z.string().min(1),
    domain: z.enum(["creation", "skill", "material"]),
    title: z.string().min(1).max(240),
    path: z.array(z.string().min(1).max(240)).max(16),
    format: z.string().min(1).max(80).optional(),
    source: z.literal("live-editor"),
    content: z.string().max(SHORT_WORKSPACE_FILE_MAX_CHARACTERS),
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
          "A truncated resource must report an originalLength larger than content."
      });
    }
    if (value.truncated !== true && value.originalLength !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["originalLength"],
        message: "An untruncated resource must omit originalLength."
      });
    }
  });
type ActiveResourceSnapshot = z.infer<typeof ActiveResourceSnapshotSchema>;

interface ComparableTextSnapshot {
  content: string;
  truncated?: boolean | undefined;
  originalLength?: number | undefined;
}

function matchesActiveResourceContent(
  candidate: string | ComparableTextSnapshot,
  active: ActiveResourceSnapshot
): boolean {
  const snapshot =
    typeof candidate === "string" ? { content: candidate } : candidate;
  const candidateLength =
    snapshot.truncated === true
      ? snapshot.originalLength
      : snapshot.content.length;
  const activeLength =
    active.truncated === true ? active.originalLength : active.content.length;
  if (
    candidateLength === undefined ||
    activeLength === undefined ||
    candidateLength !== activeLength
  ) {
    return false;
  }
  const sharedLength = Math.min(snapshot.content.length, active.content.length);
  return (
    (sharedLength > 0 || candidateLength === 0) &&
    snapshot.content.slice(0, sharedLength) ===
      active.content.slice(0, sharedLength)
  );
}

import {
  ATTACHED_CONTEXT_MAX_CONTENT_LENGTH,
  ATTACHED_CONTEXT_MAX_ITEMS
} from "../renderer-primitives";
export {
  ATTACHED_CONTEXT_MAX_CONTENT_LENGTH,
  ATTACHED_CONTEXT_MAX_ITEMS
} from "../renderer-primitives";

const AttachedContextSnapshotBaseSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(240),
  content: z.string().max(ATTACHED_CONTEXT_MAX_CONTENT_LENGTH)
});

const AttachedSkillSnapshotSchema = AttachedContextSnapshotBaseSchema.extend({
  source: z.literal("attached-skill"),
  kind: ShortSkillKindSchema.optional()
});

export const AttachedMaterialSnapshotSchema =
  AttachedContextSnapshotBaseSchema.extend({
    source: z.literal("attached-material"),
    metadata: MaterialMetadataSchema.optional(),
    kind: ShortMaterialKindSchema.optional()
  });

export const WorkspaceRuntimeContextSchema = z
  .object({
    activeResource: ActiveResourceSnapshotSchema.optional(),
    shortWorkspace: ShortWorkspaceSnapshotSchema.optional(),
    scriptWorkspace: ScriptWorkspaceSnapshotSchema.optional(),
    longWorkspace: LongWorkspaceRuntimeContextSchema.optional(),
    wemediaWorkspace: WeMediaWorkspaceRuntimeContextSchema.optional(),
    academicWorkspace: AcademicWorkspaceRuntimeContextSchema.optional(),
    mysteryWorkspace: MysteryWorkspaceRuntimeContextSchema.optional(),
    libraryWorkspace: LibraryAgentWorkspaceSnapshotSchema.optional(),
    subagentAuthoring: SubagentAuthoringRuntimeContextSchema.optional(),
    /** A fresh, tool-free session that drafts instructions from the supplied roster. */
    teamUsageAuthoring: z.literal(true).optional(),
    attachedSkills: z
      .array(AttachedSkillSnapshotSchema)
      .max(ATTACHED_CONTEXT_MAX_ITEMS)
      .optional(),
    materialCatalog: MaterialCatalogContextSchema.optional(),
    materialReadNotice: z.string().max(2000).optional(),
    attachedMaterials: z
      .array(AttachedMaterialSnapshotSchema)
      .max(ATTACHED_CONTEXT_MAX_ITEMS)
      .optional()
  })
  .superRefine((value, context) => {
    const exclusiveContexts = [
      value.shortWorkspace,
      value.scriptWorkspace,
      value.longWorkspace,
      value.wemediaWorkspace,
      value.academicWorkspace,
      value.mysteryWorkspace,
      value.libraryWorkspace,
      value.subagentAuthoring,
      value.teamUsageAuthoring
    ].filter(Boolean).length;
    if (exclusiveContexts > 1) {
      context.addIssue({
        code: "custom",
        path: ["libraryWorkspace"],
        message: "A run can use only one managed workspace context."
      });
    }
    if (value.libraryWorkspace && value.activeResource) {
      if (value.libraryWorkspace.domain !== value.activeResource.domain) {
        context.addIssue({
          code: "custom",
          path: ["libraryWorkspace", "domain"],
          message:
            "The active resource must match the library workspace domain."
        });
      }
      if (value.libraryWorkspace.activeEntryId) {
        const activeEntry = value.libraryWorkspace.entries.find(
          (entry) => entry.id === value.libraryWorkspace?.activeEntryId
        );
        if (
          !activeEntry ||
          activeEntry.documentId !== value.activeResource.id ||
          !matchesActiveResourceContent(activeEntry, value.activeResource)
        ) {
          context.addIssue({
            code: "custom",
            path: ["libraryWorkspace", "activeEntryId"],
            message:
              "The active library entry must match the live active resource snapshot."
          });
        }
      } else if (
        value.libraryWorkspace.overviewDocumentId !== value.activeResource.id ||
        !matchesActiveResourceContent(
          {
            content: value.libraryWorkspace.overview,
            ...(value.libraryWorkspace.overviewTruncated === undefined
              ? {}
              : { truncated: value.libraryWorkspace.overviewTruncated }),
            ...(value.libraryWorkspace.overviewOriginalLength === undefined
              ? {}
              : {
                  originalLength: value.libraryWorkspace.overviewOriginalLength
                })
          },
          value.activeResource
        )
      ) {
        context.addIssue({
          code: "custom",
          path: ["libraryWorkspace", "overviewDocumentId"],
          message:
            "The active library overview must match the live active resource snapshot."
        });
      }
    }
    const active = value.activeResource;
    if (!active) return;

    if (value.wemediaWorkspace && active.domain !== "creation") {
      context.addIssue({
        code: "custom",
        path: ["wemediaWorkspace"],
        message:
          "The active resource must belong to the creation domain for an wemedia workspace."
      });
    }
    if (value.academicWorkspace && active.domain !== "creation") {
      context.addIssue({
        code: "custom",
        path: ["academicWorkspace"],
        message:
          "The active resource must belong to the creation domain for an academic workspace."
      });
    }

    if (
      value.longWorkspace?.activeFileId &&
      active.id !== value.longWorkspace.activeFileId
    ) {
      context.addIssue({
        code: "custom",
        path: ["longWorkspace", "activeFileId"],
        message:
          "The active long-form file must match the live active resource snapshot."
      });
    }

    const creativeWorkspaces = [
      {
        key: "shortWorkspace",
        label: "short",
        workspace: value.shortWorkspace
      },
      {
        key: "scriptWorkspace",
        label: "script",
        workspace: value.scriptWorkspace
      }
    ] as const;
    for (const { key, label, workspace } of creativeWorkspaces) {
      if (!workspace) continue;
      // List-style character cards are separate files from the stage overview.
      // Match the same card used by the writing prompt before checking content.
      const activeCharacterItem =
        workspace.activeStageId === "character_design" &&
        workspace.characterStructure.format === "list" &&
        active.domain === "creation"
          ? workspace.characterStructure.items.find(
              (item) => item.id === active.id || item.title === active.title
            )
          : undefined;
      const matchesActiveStage = activeCharacterItem
        ? matchesActiveResourceContent(activeCharacterItem, active)
        : workspace.activeStageId === "draft"
          ? (workspace.activeSectionId === undefined &&
              active.id === workspace.expertDraft.id &&
              active.content === "") ||
            workspace.expertDraft.sections
              .filter(
                (section) =>
                  workspace.activeSectionId === undefined ||
                  section.id === workspace.activeSectionId
              )
              .some((section) =>
                [section.body, section.characterState].some(
                  (file) =>
                    file.documentId === active.id &&
                    matchesActiveResourceContent(file, active)
                )
              )
          : workspace.stages.some(
              (stage) =>
                stage.stageId === workspace.activeStageId &&
                matchesActiveResourceContent(stage, active)
            );
      if (!matchesActiveStage) {
        context.addIssue({
          code: "custom",
          path: [key, "activeStageId"],
          message: `The active ${label} stage must match the live active resource snapshot.`
        });
      }
    }
  });
export type WorkspaceRuntimeContext = z.infer<
  typeof WorkspaceRuntimeContextSchema
>;
