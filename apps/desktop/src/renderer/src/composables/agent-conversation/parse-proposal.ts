import {
  MANUAL_REVISION_WORKSPACES,
  WeMediaMutationTargetSchema,
  AcademicMutationTargetSchema,
  LibraryStructurePlanSchema
} from "@deepwrite/contracts/renderer";
import type {
  AgentApprovalMode,
  AgentEditProposal,
  AgentTextDiffHunk
} from "../../types/conversation";
import { nonnegativeInteger, validDate } from "./shared";
import {
  parseStoredDiscardSnapshot,
  parseStoredDiscardState
} from "../../utils/acceptedEditDiscardPersistence";
import {
  isStoredLongProposalCandidate,
  normalizeStoredLongProposalStatusMessage
} from "./long-proposal-persistence-compatibility";
import { parseStoredLibraryTarget } from "./library-target";
import { parseStoredStaleBase } from "./parse-stale-base";
import { parseStoredTextDiffHunk } from "./parse-diff";
import {
  parseStoredDraftSectionCreationTarget,
  parseStoredDraftSectionRenameTarget,
  parseStoredDraftSectionDeletionTarget
} from "./parse-draft-targets";
import {
  parseStoredCharacterStructureTarget,
  parseStoredPlotStructureTarget
} from "./parse-structure-targets";
import {
  parseStoredLongWorldbuildingTarget,
  parseStoredLongCharacterTarget,
  parseStoredLongPlotDesignTarget,
  parseStoredLongDraftTarget
} from "./parse-long-targets";
import { isRecord } from "@deepwrite/shared";
export function parseStoredEditProposal(
  value: unknown
): AgentEditProposal | undefined {
  const isLongFormProposalCandidate = isStoredLongProposalCandidate(value);
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.runId !== "string" ||
    typeof value.workspaceId !== "string" ||
    typeof value.stageId !== "string" ||
    value.stageId.length > 120 ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value.stageId) ||
    typeof value.documentId !== "string" ||
    typeof value.title !== "string" ||
    typeof value.summary !== "string" ||
    ![
      "pending",
      "accepting",
      "accepted",
      "rejected",
      "conflict",
      "error"
    ].includes(String(value.status)) ||
    (!isLongFormProposalCandidate && typeof value.baseRevision !== "string") ||
    (!isLongFormProposalCandidate &&
      typeof value.proposedRevision !== "string") ||
    (value.proposedText !== undefined &&
      typeof value.proposedText !== "string") ||
    !Array.isArray(value.toolCallIds) ||
    !value.toolCallIds.every((toolCallId) => typeof toolCallId === "string") ||
    !nonnegativeInteger(value.additions) ||
    !nonnegativeInteger(value.deletions) ||
    !Array.isArray(value.hunks) ||
    (value.truncated !== undefined && typeof value.truncated !== "boolean") ||
    (value.statusMessage !== undefined &&
      typeof value.statusMessage !== "string") ||
    (value.laneId !== undefined && typeof value.laneId !== "string") ||
    (value.generation !== undefined &&
      (!nonnegativeInteger(value.generation) || value.generation < 1)) ||
    (value.approvalMode !== undefined &&
      value.approvalMode !== "request-approval" &&
      value.approvalMode !== "auto-approve") ||
    (value.predecessorProposalId !== undefined &&
      typeof value.predecessorProposalId !== "string") ||
    (!isLongFormProposalCandidate &&
      value.sourceBaseRevision !== undefined &&
      typeof value.sourceBaseRevision !== "string") ||
    (value.decisionToken !== undefined &&
      typeof value.decisionToken !== "string") ||
    (value.provisionalExpertSection !== undefined &&
      typeof value.provisionalExpertSection !== "boolean") ||
    (value.provisionalCharacterItemId !== undefined &&
      typeof value.provisionalCharacterItemId !== "string") ||
    !validDate(value.createdAt) ||
    !validDate(value.updatedAt)
  ) {
    return undefined;
  }
  const experience = value.manualRevisionExperienceTarget;
  let manualRevisionExperienceTarget: AgentEditProposal["manualRevisionExperienceTarget"];
  if (value.stageId === "manual-experience" || experience !== undefined) {
    if (
      value.stageId !== "manual-experience" ||
      !isRecord(experience) ||
      typeof value.baseText !== "string" ||
      experience.bookId !== value.workspaceId ||
      !Array.isArray(experience.sourceRecordIds) ||
      !experience.sourceRecordIds.every(
        (id) => typeof id === "string" && /^mr_[A-Za-z0-9_-]{4,80}$/u.test(id)
      ) ||
      (experience.baseUpdatedAt !== undefined &&
        !validDate(experience.baseUpdatedAt))
    )
      return undefined;
    const workspace = MANUAL_REVISION_WORKSPACES.find(
      (item) => item === experience.workspace
    );
    if (!workspace) return undefined;
    manualRevisionExperienceTarget = {
      workspace,
      bookId: value.workspaceId,
      sourceRecordIds: [...experience.sourceRecordIds],
      ...(typeof experience.baseUpdatedAt === "string"
        ? { baseUpdatedAt: experience.baseUpdatedAt }
        : {})
    };
  }
  const parsedStructure = LibraryStructurePlanSchema.safeParse(
    value.libraryStructureTarget
  );
  const libraryStructureTarget = parsedStructure.success
    ? parsedStructure.data
    : undefined;
  if (value.libraryStructureTarget !== undefined && !libraryStructureTarget)
    return undefined;
  const libraryTarget = parseStoredLibraryTarget(value.libraryTarget);
  const longWorldbuildingTarget = parseStoredLongWorldbuildingTarget(
    value.longWorldbuildingTarget
  );
  const longCharacterTarget = parseStoredLongCharacterTarget(
    value.longCharacterTarget
  );
  const longPlotDesignTarget = parseStoredLongPlotDesignTarget(
    value.longPlotDesignTarget
  );
  const longDraftTarget = parseStoredLongDraftTarget(value.longDraftTarget);
  const wemediaMutationTarget =
    value.stageId === "wemedia"
      ? WeMediaMutationTargetSchema.safeParse(value.wemediaMutationTarget).data
      : undefined;
  if (
    (value.stageId === "wemedia" && !wemediaMutationTarget) ||
    (value.stageId !== "wemedia" && value.wemediaMutationTarget !== undefined)
  )
    return undefined;
  const academicMutationTarget =
    value.stageId === "academic"
      ? AcademicMutationTargetSchema.safeParse(value.academicMutationTarget)
          .data
      : undefined;
  const academicBaseProjectRevision =
    academicMutationTarget &&
    nonnegativeInteger(value.academicBaseProjectRevision)
      ? value.academicBaseProjectRevision
      : undefined;
  const missingAcademicTarget =
    value.stageId === "academic" &&
    !academicMutationTarget &&
    ["pending", "accepting", "error"].includes(String(value.status));
  const isLongFormProposal = Boolean(
    longWorldbuildingTarget ||
    longCharacterTarget ||
    longPlotDesignTarget ||
    longDraftTarget
  );
  if (
    (value.stageId === "library" &&
      !libraryTarget &&
      !libraryStructureTarget) ||
    (value.stageId !== "library" && value.libraryTarget !== undefined) ||
    (value.stageId === "long-worldbuilding" && !longWorldbuildingTarget) ||
    (value.stageId !== "long-worldbuilding" &&
      value.longWorldbuildingTarget !== undefined) ||
    (value.stageId === "long-character" && !longCharacterTarget) ||
    (value.stageId !== "long-character" &&
      value.longCharacterTarget !== undefined) ||
    (value.stageId === "long-plot-design" && !longPlotDesignTarget) ||
    (value.stageId !== "long-plot-design" &&
      value.longPlotDesignTarget !== undefined) ||
    (value.stageId === "long-draft" && !longDraftTarget) ||
    (value.stageId !== "long-draft" && value.longDraftTarget !== undefined)
  ) {
    return undefined;
  }
  const draftSectionCreationTarget = parseStoredDraftSectionCreationTarget(
    value.draftSectionCreationTarget
  );
  if (
    value.draftSectionCreationTarget !== undefined &&
    !draftSectionCreationTarget
  ) {
    return undefined;
  }
  const draftSectionRenameTarget = parseStoredDraftSectionRenameTarget(
    value.draftSectionRenameTarget
  );
  if (
    value.draftSectionRenameTarget !== undefined &&
    !draftSectionRenameTarget
  ) {
    return undefined;
  }
  const draftSectionDeletionTarget = parseStoredDraftSectionDeletionTarget(
    value.draftSectionDeletionTarget
  );
  if (
    value.draftSectionDeletionTarget !== undefined &&
    !draftSectionDeletionTarget
  ) {
    return undefined;
  }
  const characterStructureTarget = parseStoredCharacterStructureTarget(
    value.characterStructureTarget
  );
  if (
    value.characterStructureTarget !== undefined &&
    !characterStructureTarget
  ) {
    return undefined;
  }
  const plotStructureTarget = parseStoredPlotStructureTarget(
    value.plotStructureTarget
  );
  if (value.plotStructureTarget !== undefined && !plotStructureTarget) {
    return undefined;
  }
  const writingContextTarget =
    isRecord(value.writingContextTarget) &&
    typeof value.writingContextTarget.bookId === "string" &&
    value.writingContextTarget.bookId === value.workspaceId
      ? { bookId: value.writingContextTarget.bookId }
      : undefined;
  if (value.writingContextTarget !== undefined && !writingContextTarget) {
    return undefined;
  }
  const hunks = value.hunks
    .map(parseStoredTextDiffHunk)
    .filter((hunk): hunk is AgentTextDiffHunk => hunk !== undefined);
  if (hunks.length !== value.hunks.length) return undefined;
  const discardSnapshot = parseStoredDiscardSnapshot(value.discardSnapshot);
  const discardState = parseStoredDiscardState(value.discardState);
  const staleBase = parseStoredStaleBase(value.staleBase);
  const statusMessage = missingAcademicTarget
    ? "缺少原始学术提案，请基于最新内容重新生成。"
    : isLongFormProposal
      ? normalizeStoredLongProposalStatusMessage(value.statusMessage)
      : (value.statusMessage as string | undefined);
  if (
    !isLongFormProposal &&
    ((value.discardSnapshot !== undefined && !discardSnapshot) ||
      (value.discardState !== undefined && !discardState))
  ) {
    return undefined;
  }
  return {
    id: value.id,
    ...(manualRevisionExperienceTarget && typeof value.baseText === "string"
      ? { manualRevisionExperienceTarget, baseText: value.baseText }
      : {}),
    ...(value.laneId === undefined ? {} : { laneId: value.laneId }),
    ...(value.generation === undefined
      ? {}
      : { generation: value.generation as number }),
    ...(value.approvalMode === undefined
      ? {}
      : { approvalMode: value.approvalMode as AgentApprovalMode }),
    ...(value.predecessorProposalId === undefined
      ? {}
      : { predecessorProposalId: value.predecessorProposalId }),
    ...(!isLongFormProposal && typeof value.sourceBaseRevision === "string"
      ? { sourceBaseRevision: value.sourceBaseRevision }
      : {}),
    ...(value.decisionToken === undefined
      ? {}
      : { decisionToken: value.decisionToken }),
    runId: value.runId,
    workspaceId: value.workspaceId,
    stageId: value.stageId as AgentEditProposal["stageId"],
    documentId: value.documentId,
    title: value.title,
    summary: value.summary,
    status: missingAcademicTarget
      ? "conflict"
      : value.status === "accepting"
        ? "pending"
        : (value.status as AgentEditProposal["status"]),
    ...(!isLongFormProposal && typeof value.baseRevision === "string"
      ? { baseRevision: value.baseRevision }
      : {}),
    ...(!isLongFormProposal && typeof value.proposedRevision === "string"
      ? { proposedRevision: value.proposedRevision }
      : {}),
    ...(value.proposedText === undefined
      ? {}
      : { proposedText: value.proposedText }),
    toolCallIds: [...value.toolCallIds] as string[],
    additions: value.additions,
    deletions: value.deletions,
    hunks,
    ...(value.truncated === undefined ? {} : { truncated: value.truncated }),
    ...(statusMessage === undefined ? {} : { statusMessage }),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    ...(discardSnapshot &&
    (!isLongFormProposal || discardSnapshot.longRestorePointId)
      ? { discardSnapshot }
      : {}),
    ...(discardState &&
    (!isLongFormProposal || discardSnapshot?.longRestorePointId)
      ? { discardState }
      : {}),
    ...(staleBase ? { staleBase } : {}),
    ...(typeof value.userEditedText === "string"
      ? {
          userEditedText: value.userEditedText,
          ...(value.userEditedTextTruncated === true
            ? { userEditedTextTruncated: true }
            : {})
        }
      : {}),
    ...(libraryStructureTarget ? { libraryStructureTarget } : {}),
    ...(wemediaMutationTarget
      ? {
          wemediaMutationTarget,
          ...(nonnegativeInteger(value.wemediaBaseProjectRevision)
            ? { wemediaBaseProjectRevision: value.wemediaBaseProjectRevision }
            : {}),
          ...(nonnegativeInteger(value.wemediaAppliedProjectRevision)
            ? {
                wemediaAppliedProjectRevision:
                  value.wemediaAppliedProjectRevision
              }
            : {})
        }
      : {}),
    ...(academicMutationTarget ? { academicMutationTarget } : {}),
    ...(academicBaseProjectRevision === undefined
      ? {}
      : { academicBaseProjectRevision }),
    ...(libraryTarget ? { libraryTarget } : {}),
    ...(longWorldbuildingTarget ? { longWorldbuildingTarget } : {}),
    ...(longCharacterTarget ? { longCharacterTarget } : {}),
    ...(longPlotDesignTarget ? { longPlotDesignTarget } : {}),
    ...(longDraftTarget ? { longDraftTarget } : {}),
    ...(draftSectionCreationTarget ? { draftSectionCreationTarget } : {}),
    ...(draftSectionRenameTarget ? { draftSectionRenameTarget } : {}),
    ...(draftSectionDeletionTarget ? { draftSectionDeletionTarget } : {}),
    ...(characterStructureTarget ? { characterStructureTarget } : {}),
    ...(plotStructureTarget ? { plotStructureTarget } : {}),
    ...(writingContextTarget ? { writingContextTarget } : {}),
    ...(value.provisionalExpertSection
      ? { provisionalExpertSection: true }
      : {}),
    ...(typeof value.provisionalCharacterItemId === "string"
      ? { provisionalCharacterItemId: value.provisionalCharacterItemId }
      : {})
  };
}
