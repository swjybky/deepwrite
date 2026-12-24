import { type Ref } from "vue";
import {
  LongWorkspaceOperationBatchSchema,
  MaterialStageIdSchema,
  SkillStageIdSchema,
  catalogDraftBodyDocumentId,
  catalogDraftCharacterStateDocumentId,
  createShortWorkspaceContentRevision,
  isProvisionalExpertDraftSectionId,
  parseCatalogDraftDocumentId,
  type CharacterStructureMutation
} from "@deepwrite/contracts";
import { createScopedTranslator } from "../i18n";
import { formatError } from "../i18n/errors";
import type {
  AgentApprovalMode,
  AgentEditProposal
} from "../types/conversation";
import { resolveLongWorkspaceApi } from "../types/longWorkspace";
import type { WorkspaceDocument } from "../types/workspace";
import { textEditDiscardSnapshot } from "../utils/acceptedEditDiscard";
import {
  agentEditProposalGenerationId,
  agentEditProposalId,
  latestAgentEditProposalInLane,
  resolveAgentEditProposalGeneration,
  resolveAgentEditorMutationText
} from "../utils/agentEditReview";
import { editedProposalPatch } from "../utils/agentProposalEdit";
import { buildAgentTextDiff } from "../utils/agentTextDiff";
import { captureWorkspaceDocumentBaselines } from "../utils/catalogSaveReconciliation";
import { draftCharacterStateTitle } from "../utils/draftFileTitles";
import {
  blockedEditProposalIds,
  deriveLongMutationReviewFromBatch,
  findSameRunLongPrerequisites,
  longMutationProposalDiff
} from "../utils/longMutationProposal";
import { resolveProvisionalWriteStagingMode } from "../utils/provisionalExpertSectionStaging";
import { createAcceptedEditDiscardCoordinator } from "./accepted-edit-discard";
import { createWeMediaProposalLane } from "./proposal-coordinator/wemedia-proposal-lane";
import { createAcademicProposalLane } from "./proposal-coordinator/academic-proposal-lane";
import {
  createdDraftSectionsAreVisible,
  saveCreatedCharacterContent,
  saveCreatedDraftSectionContents
} from "./proposal-coordinator/creation-content";
import { reconcileCreationDependencyAfterAttempt } from "./proposal-coordinator/creation-dependency";
import { loadProposalDocument } from "./proposal-coordinator/document-content";
import {
  authorizeProposalEvent,
  isShortProposalConversationActive,
  resolveLongProposalConversation,
  resolveProposalApprovalMode,
  resolveShortProposalConversation
} from "./proposal-coordinator/event-authorization";
import { createLibraryProposalStager } from "./proposal-coordinator/library-staging";
import {
  acceptLibraryStructureProposal,
  savesLibraryStructureNow,
  stageLibraryStructureProposal as stageLibraryStructure
} from "./proposal-coordinator/library-structure";
import {
  acceptLongStructureBatch,
  joinsLongStructureBatch
} from "./proposal-coordinator/long-structure-batch";
import {
  runLongProposalAccept,
  type LongProposalAcceptDeps
} from "./proposal-coordinator/long-accept";
import {
  longCharacterBatchForFiles,
  longWorldbuildingBatchForFile
} from "./proposal-coordinator/long-file-proposal-batches";
import { previewLongProposalImpact } from "./proposal-coordinator/long-impact-approval";
import { createLongWorldbuildingProposalLane } from "./proposal-coordinator/long-worldbuilding-lane";
import { notifyWritingContextUpdated } from "./writingContextSync";
import { createPlotStructureProposalLane } from "./proposal-coordinator/plot-structure-lane";
import { createProposalQueue } from "./proposal-coordinator/queue";
import {
  shortAgentCheckedDocumentWrite,
  shortAgentDirectDocumentWrite
} from "./proposal-coordinator/short-direct-write";
import {
  expectedDiskRevision,
  resolveTextProposalAcceptBase,
  resolvedStaleBase,
  stagedStaleBase,
  staleRevisionAfterConflict,
  staleTextProposalPatch
} from "./proposal-coordinator/stale-base";
import type {
  AgentEditReviewRequest as BaseAgentEditReviewRequest,
  LongCharacterFileMutationEvent,
  LongDraftMutationEvent,
  LongPlotDesignMutationEvent,
  LongWorldbuildingFileMutationEvent,
  ProposalCoordinatorContext,
  ProposalCoordinatorNotifications,
  QueuedAgentEdit,
  WorkspaceEditorMutationEvent
} from "./proposal-coordinator/types";
import {
  stageManualExperience,
  acceptManualExperience
} from "./proposal-coordinator/manual-experience";
import { conversationVersionOrigin } from "./proposal-coordinator/version-origin";
import type { AgentConversationController } from "./useAgentConversation";

const t = createScopedTranslator("workspace");

export type {
  ProposalCoordinatorContext,
  ProposalCoordinatorNotifications,
  QueuedAgentEdit
};

interface AgentEditReviewRequest extends BaseAgentEditReviewRequest {
  /** Accept the user's rewrite of the proposed text instead. */
  editedText?: string;
}

export function useProposalCoordinator(context: ProposalCoordinatorContext) {
  const acceptedEditDiscard = createAcceptedEditDiscardCoordinator(context);
  const { api, notifications: uiMessage } = context;
  const {
    snapshot: catalogSnapshot,
    projection: catalogProjection,
    catalogBook,
    findCatalogLibrary,
    loadSnapshot: loadCatalogSnapshot,
    applyAcceptedDocumentLocally: applyAcceptedAgentDocumentLocally,
    applyCreatedLibraryEntry,
    applySavedLibraryEntry,
    applyUpdatedLibrary: applyUpdatedCatalogLibrary,
    isConflict: isCatalogConflict,
    refreshBookAfterSave: refreshBookAfterSuccessfulDocumentSave
  } = context.catalog;
  /**
   * Text the latest accepted agent write left in each document. A base moved
   * only by agent writes is not a user edit (see proposal-coordinator/stale-base.ts).
   */
  const agentWrittenRevisions = new Map<string, string>();
  const {
    documents,
    drafts: editorDrafts,
    liveDocuments: liveWorkspaceDocuments,
    selectedDraftFileKinds,
    selectedExpertSectionIds,
    acceptingWorkspaceIds: acceptingAgentEditWorkspaceIds,
    savingDocumentIds,
    rememberWorkspaceMutationEvent,
    setDocumentAccepting: setAgentEditDocumentAccepting,
    setWorkspaceAccepting: setAgentEditWorkspaceAccepting
  } = context.editor;
  function findLiveWorkspaceDocument(
    predicate: (document: WorkspaceDocument) => boolean
  ): WorkspaceDocument | undefined {
    const found = liveWorkspaceDocuments.value.find(predicate);
    if (!found) return undefined;
    const draft = editorDrafts.value[found.id];
    return draft
      ? { ...found, title: draft.title, content: draft.content }
      : found;
  }
  const {
    active: activeConversation,
    activeLong: activeLongConversation,
    all: allConversations,
    remove: removeConversation,
    legacyDraftSectionKeys: legacyDraftSectionConversationKeys
  } = context.conversations;
  const {
    activeBookId: activeLongBookId,
    books: longBooks,
    refreshWorkspaceAfterProposal: refreshLongProposalWorkspace,
    saveActiveEditorChanges: saveActiveLongEditorChanges
  } = context.longWorkspace;
  const { selectedResourceId, activeCreationResourceId, rightCollapsed } =
    context.navigation;
  const proposalQueue = createProposalQueue({
    apply: (queued) =>
      applyAgentEdit(
        queued.conversation,
        {
          runId: queued.runId,
          proposalId: queued.proposalId,
          decision: "accept"
        },
        queued.automatic,
        {
          decisionToken: queued.decisionToken,
          expectedProposedRevision: queued.expectedProposedRevision
        }
      ),
    joinsBatch: joinsLongStructureBatch,
    applyBatch: (group) => acceptLongStructureBatch(longAcceptDeps, group),
    priority: autoApproveEditPriority,
    reportUnexpectedError: (error) => {
      uiMessage.error(
        formatError(error, t("proposalCoordinator.failedToApproveAgentEdits"))
      );
    }
  });
  const {
    removeQueuedAgentEdit,
    queueAgentEdit,
    scheduleQueuedAgentEdits,
    hasQueuedAgentEdits,
    invokeWhileActive,
    drain,
    dispose
  } = proposalQueue;
  const acceptedLibraryMutationCounts = new Map<string, number>();
  const acceptedProvisionalExpertSectionIds = new Map<
    string,
    Map<string, string>
  >();

  const weMediaProposalLane = createWeMediaProposalLane(
    context,
    queueAgentEdit
  );
  const academicProposalLane = createAcademicProposalLane(context, {
    queueAgentEdit: (...args) => queueAgentEdit(...args)
  });

  const plotStructureProposalLane = createPlotStructureProposalLane({
    api,
    catalogBook,
    loadCatalogSnapshot,
    documents: () => documents.value,
    applyAcceptedDocumentLocally: applyAcceptedAgentDocumentLocally,
    isCatalogConflict,
    isWorkspaceAccepting: (workspaceId) =>
      acceptingAgentEditWorkspaceIds.value.has(workspaceId),
    setWorkspaceAccepting: setAgentEditWorkspaceAccepting,
    notifications: uiMessage,
    queueAgentEdit: (...args) => queueAgentEdit(...args)
  });

  const longAcceptDeps: LongProposalAcceptDeps = {
    acceptingAgentEditWorkspaceIds,
    setAgentEditWorkspaceAccepting,
    activeLongBookId,
    longBooks: longBooks as Ref<typeof longBooks.value>,
    saveActiveLongEditorChanges,
    refreshLongProposalWorkspace,
    removeQueuedAgentEdit,
    uiMessage
  };
  const { accept: acceptLongWorldbuildingFileProposal } =
    createLongWorldbuildingProposalLane(longAcceptDeps);

  function isUnsettledProposalStatus(
    status: AgentEditProposal["status"],
    includeAccepting = true
  ): boolean {
    return (
      status === "pending" ||
      status === "error" ||
      (includeAccepting && status === "accepting")
    );
  }

  function isProposalSettledOrUnreserved(
    proposal: AgentEditProposal,
    reserved = false
  ): boolean {
    return (
      (proposal.status === "accepting" && !reserved) ||
      proposal.status === "accepted" ||
      proposal.status === "rejected" ||
      proposal.status === "conflict"
    );
  }

  function failProposal(
    conversation: AgentConversationController,
    request: Pick<AgentEditReviewRequest, "runId" | "proposalId">,
    status: "error" | "conflict",
    message: string,
    notify: "error" | "warning" = status === "conflict" ? "warning" : "error"
  ): void {
    conversation.updateEditProposal(request.runId, request.proposalId, {
      status,
      statusMessage: message
    });
    uiMessage[notify](message);
  }

  function failToolStaging(
    conversation: AgentConversationController,
    event: { payload: { runId: string; toolCallId: string } },
    message: string,
    notify: "warning" | "error" = "warning"
  ): void {
    conversation.markToolConflict(
      event.payload.runId,
      event.payload.toolCallId,
      message
    );
    uiMessage[notify](message);
  }

  function requireCatalogApi(
    conversation: AgentConversationController,
    request: Pick<AgentEditReviewRequest, "runId" | "proposalId">
  ) {
    const currentApi = api();
    if (!currentApi) {
      failProposal(
        conversation,
        request,
        "error",
        t("short.theDesktopFileServiceIsUnavailable")
      );
      return undefined;
    }
    return currentApi;
  }

  function findDraftDirectoryAndBook(workspaceId: string) {
    return {
      directory: catalogProjection.value?.draftDirectories.find(
        (candidate) => candidate.workspaceId === workspaceId
      ),
      book: catalogBook(workspaceId)
    };
  }

  function guardWorkspaceAccepting(
    conversation: AgentConversationController,
    request: Pick<AgentEditReviewRequest, "runId" | "proposalId">,
    proposal: AgentEditProposal,
    automatic: boolean,
    busyMessage: string
  ): boolean {
    if (!acceptingAgentEditWorkspaceIds.value.has(proposal.workspaceId)) {
      return false;
    }
    conversation.updateEditProposal(request.runId, request.proposalId, {
      status: automatic ? "error" : "pending",
      statusMessage: busyMessage
    });
    uiMessage.info(busyMessage);
    return true;
  }

  async function runWorkspaceAcceptTransaction(options: {
    conversation: AgentConversationController;
    request: AgentEditReviewRequest;
    proposal: AgentEditProposal;
    automatic: boolean;
    busyMessage?: string;
    acceptingMessage: string;
    fallbackErrorMessage: string;
    conflictMessageOverride?: string;
    reloadSnapshotOnError?: "always" | "conflict-only";
    warnOnConflict?: boolean;
    onError?: (conflict: boolean) => void;
    execute: () => Promise<void>;
  }): Promise<void> {
    const {
      conversation,
      request,
      proposal,
      automatic,
      busyMessage,
      acceptingMessage,
      fallbackErrorMessage,
      conflictMessageOverride,
      reloadSnapshotOnError = "always",
      warnOnConflict = false,
      onError,
      execute
    } = options;
    if (
      busyMessage !== undefined &&
      guardWorkspaceAccepting(
        conversation,
        request,
        proposal,
        automatic,
        busyMessage
      )
    ) {
      return;
    }
    conversation.updateEditProposal(request.runId, request.proposalId, {
      status: "accepting",
      statusMessage: acceptingMessage
    });
    setAgentEditWorkspaceAccepting(proposal.workspaceId, true);
    try {
      await execute();
    } catch (error: unknown) {
      const conflict = isCatalogConflict(error);
      if (reloadSnapshotOnError === "always") {
        await loadCatalogSnapshot();
      }
      const message =
        conflict && conflictMessageOverride
          ? conflictMessageOverride
          : formatError(error, fallbackErrorMessage);
      conversation.updateEditProposal(request.runId, request.proposalId, {
        status: conflict ? "conflict" : "error",
        statusMessage: message
      });
      onError?.(conflict);
      if (reloadSnapshotOnError === "conflict-only" && conflict) {
        await loadCatalogSnapshot();
      }
      if (conflict && warnOnConflict) {
        uiMessage.warning(message);
      } else {
        uiMessage.error(message);
      }
    } finally {
      setAgentEditWorkspaceAccepting(proposal.workspaceId, false);
    }
  }

  function conflictMatchingProposals(
    conversation: AgentConversationController,
    runId: string,
    message: string,
    includeAccepting: boolean,
    matches: (candidate: AgentEditProposal) => boolean
  ): void {
    for (const candidate of conversation.listEditProposals(runId)) {
      if (
        !isUnsettledProposalStatus(candidate.status, includeAccepting) ||
        !matches(candidate)
      ) {
        continue;
      }
      removeQueuedAgentEdit(conversation, candidate.runId, candidate.id);
      conversation.updateEditProposal(candidate.runId, candidate.id, {
        status: "conflict",
        proposedText: undefined,
        statusMessage: message
      });
    }
  }

  function libraryMutationCountKey(proposal: AgentEditProposal): string {
    const target = proposal.libraryTarget!;
    return `${proposal.runId}\u0000${target.domain}\u0000${target.libraryId}\u0000${target.baseProjectRevision ?? "legacy"}`;
  }

  function currentLibraryProjectRevisionMatches(
    proposal: AgentEditProposal,
    currentRevision: number | undefined
  ): boolean {
    const baseRevision = proposal.libraryTarget?.baseProjectRevision;
    if (baseRevision === undefined || currentRevision === undefined) {
      return baseRevision === currentRevision;
    }
    const acceptedCount =
      acceptedLibraryMutationCounts.get(libraryMutationCountKey(proposal)) ?? 0;
    return currentRevision === baseRevision + acceptedCount;
  }

  function rememberAcceptedLibraryMutation(proposal: AgentEditProposal): void {
    const key = libraryMutationCountKey(proposal);
    acceptedLibraryMutationCounts.set(
      key,
      (acceptedLibraryMutationCounts.get(key) ?? 0) + 1
    );
    while (acceptedLibraryMutationCounts.size > 2_000) {
      const oldest = acceptedLibraryMutationCounts.keys().next().value as
        string | undefined;
      if (!oldest) break;
      acceptedLibraryMutationCounts.delete(oldest);
    }
  }

  async function acceptLibraryCreationProposal(
    conversation: AgentConversationController,
    request: AgentEditReviewRequest,
    proposal: AgentEditProposal,
    automatic: boolean
  ): Promise<void> {
    const target = proposal.libraryTarget;
    if (
      !target ||
      target.operation !== "create" ||
      typeof proposal.proposedText !== "string"
    ) {
      failProposal(
        conversation,
        request,
        "error",
        t(
          "proposalCoordinator.thePendingNewEntryIsMissingCompleteContentGenerate"
        )
      );
      return;
    }
    const currentApi = requireCatalogApi(conversation, request);
    if (!currentApi) return;
    const library = findCatalogLibrary(target.domain, target.libraryId);
    const readOnly =
      !library ||
      (target.domain === "skill" &&
        "isBuiltin" in library &&
        library.isBuiltin);
    if (readOnly) {
      failProposal(
        conversation,
        request,
        "conflict",
        t("proposalCoordinator.theDestinationLibraryIsUnavailableOrReadOnlyThe")
      );
      return;
    }
    if (
      !currentLibraryProjectRevisionMatches(proposal, library.projectRevision)
    ) {
      failProposal(
        conversation,
        request,
        "conflict",
        t(
          "proposalCoordinator.theLibraryDirectoryChangedNoEntryWasCreatedGenerate"
        )
      );
      return;
    }
    const proposedText = proposal.proposedText;
    await runWorkspaceAcceptTransaction({
      conversation,
      request,
      proposal,
      automatic,
      busyMessage: t(
        "proposalCoordinator.otherEditsToThisLibraryAreBeingSavedWait"
      ),
      acceptingMessage: automatic
        ? t(
            "proposalCoordinator.automaticallyApprovingAndCreatingTheLibraryEntry"
          )
        : t("proposalCoordinator.checkingTheLibraryVersionAndCreatingTheEntry"),
      fallbackErrorMessage: t(
        "catalogLibraryTransactionsCoordinator.failedToCreateLibraryEntry"
      ),
      conflictMessageOverride: t(
        "proposalCoordinator.theLibraryWasUpdatedExternallyNoEntryWasCreated"
      ),
      reloadSnapshotOnError: "conflict-only",
      warnOnConflict: true,
      execute: async () => {
        const commonInput = {
          libraryId: target.libraryId,
          ...(target.managementScope
            ? { managementScope: target.managementScope }
            : {}),
          title: proposal.title,
          content: proposedText,
          ...(library.projectRevision === undefined
            ? {}
            : { baseProjectRevision: library.projectRevision })
        };
        const created =
          target.domain === "material"
            ? await currentApi.catalog.createLibraryEntry({
                ...commonInput,
                domain: "material",
                stageId: MaterialStageIdSchema.parse(target.stageId)
              })
            : await currentApi.catalog.createLibraryEntry({
                ...commonInput,
                domain: "skill",
                stageId: SkillStageIdSchema.parse(target.stageId)
              });
        const nextProjectRevision =
          library.projectRevision === undefined
            ? undefined
            : library.projectRevision + 1;
        await applyCreatedLibraryEntry(
          target.domain,
          target.libraryId,
          created,
          nextProjectRevision
        );
        rememberAcceptedLibraryMutation(proposal);
        const createdDocument = documents.value.find(
          (document) =>
            document.domain === target.domain &&
            document.libraryId === target.libraryId &&
            document.catalogEntryId === created.id
        );
        conversation.updateEditProposal(request.runId, request.proposalId, {
          status: "accepted",
          proposedText: undefined,
          ...(createdDocument ? { documentId: createdDocument.id } : {}),
          libraryTarget: {
            ...target,
            entryId: created.id
          },
          statusMessage: automatic
            ? t(
                "proposalCoordinator.libraryEntryAutomaticallyApprovedAndCreated"
              )
            : t("proposalCoordinator.createdAndSavedToLocalMarkdown")
        });
        if (createdDocument && !target.managementScope) {
          selectedResourceId.value = createdDocument.id;
          rightCollapsed.value = false;
        }
        uiMessage.success(
          automatic
            ? t(
                "proposalCoordinator.libraryEntryAutomaticallyApprovedAndCreated2"
              )
            : t("proposalCoordinator.libraryEntryCreated")
        );
      }
    });
  }

  function provisionalExpertSectionMapKey(
    runId: string,
    workspaceId: string
  ): string {
    return `${runId}\u0000${workspaceId}`;
  }

  function rememberProvisionalExpertSectionMapping(
    runId: string,
    workspaceId: string,
    provisionalSectionId: string,
    realSectionId: string
  ): void {
    const key = provisionalExpertSectionMapKey(runId, workspaceId);
    const map =
      acceptedProvisionalExpertSectionIds.get(key) ?? new Map<string, string>();
    map.set(provisionalSectionId, realSectionId);
    acceptedProvisionalExpertSectionIds.set(key, map);
    while (acceptedProvisionalExpertSectionIds.size > 2_000) {
      const oldest = acceptedProvisionalExpertSectionIds.keys().next().value as
        string | undefined;
      if (!oldest) break;
      acceptedProvisionalExpertSectionIds.delete(oldest);
    }
  }

  function resolveProvisionalExpertSectionId(
    runId: string,
    workspaceId: string,
    sectionId: string
  ): string {
    if (!isProvisionalExpertDraftSectionId(sectionId)) return sectionId;
    return (
      acceptedProvisionalExpertSectionIds
        .get(provisionalExpertSectionMapKey(runId, workspaceId))
        ?.get(sectionId) ?? sectionId
    );
  }

  function findPendingDraftSectionCreationForProvisional(
    conversation: AgentConversationController,
    runId: string,
    provisionalSectionId: string
  ): AgentEditProposal | undefined {
    return conversation
      .listEditProposals(runId)
      .find(
        (proposal) =>
          isUnsettledProposalStatus(proposal.status) &&
          Boolean(
            proposal.draftSectionCreationTarget?.sections.some(
              (section) => section.provisionalSectionId === provisionalSectionId
            )
          )
      );
  }

  function findPendingCharacterCreationForProvisional(
    conversation: AgentConversationController,
    runId: string,
    itemId: string
  ): AgentEditProposal | undefined {
    return conversation.listEditProposals(runId).find((proposal) => {
      const mutation = proposal.characterStructureTarget?.mutation;
      return (
        isUnsettledProposalStatus(proposal.status) &&
        mutation?.type === "createItem" &&
        mutation.itemId === itemId
      );
    });
  }

  function remapProvisionalExpertSectionFileProposals(
    conversation: AgentConversationController,
    runId: string,
    workspaceId: string,
    mapping: ReadonlyMap<string, string>
  ): void {
    for (const proposal of conversation.listEditProposals(runId)) {
      if (
        !proposal.provisionalExpertSection ||
        !isUnsettledProposalStatus(proposal.status)
      ) {
        continue;
      }
      for (const [provisionalSectionId, realSectionId] of mapping) {
        const provisionalBodyId =
          catalogDraftBodyDocumentId(provisionalSectionId);
        const provisionalStateId =
          catalogDraftCharacterStateDocumentId(provisionalSectionId);
        const fileKind =
          proposal.documentId === provisionalBodyId
            ? ("body" as const)
            : proposal.documentId === provisionalStateId
              ? ("character-state" as const)
              : undefined;
        if (!fileKind) continue;
        const realDocument = findLiveWorkspaceDocument(
          (document) =>
            document.workspaceId === workspaceId &&
            document.stageId === "draft" &&
            document.expertSectionId === realSectionId &&
            document.draftFileKind === fileKind
        );
        if (!realDocument) continue;
        conversation.updateEditProposal(runId, proposal.id, {
          documentId: realDocument.id,
          title: realDocument.title,
          provisionalExpertSection: false,
          baseRevision: proposal.predecessorProposalId
            ? (proposal.baseRevision ??
              createShortWorkspaceContentRevision(realDocument.content))
            : createShortWorkspaceContentRevision(realDocument.content),
          statusMessage:
            proposal.statusMessage ??
            t(
              "proposalCoordinator.linkedToTheNewlyCreatedChapterFileContentWill"
            )
        });
        break;
      }
    }
  }

  function restoreAcceptedDraftSectionCreationMappings(
    conversation: AgentConversationController
  ): void {
    for (const message of conversation.messages.value) {
      for (const proposal of message.editProposals ?? []) {
        if (
          proposal.status !== "accepted" ||
          !proposal.draftSectionCreationTarget
        ) {
          continue;
        }
        const mapping = new Map<string, string>();
        for (const section of proposal.draftSectionCreationTarget.sections) {
          if (!section.realSectionId) continue;
          mapping.set(section.provisionalSectionId, section.realSectionId);
          rememberProvisionalExpertSectionMapping(
            proposal.runId,
            proposal.workspaceId,
            section.provisionalSectionId,
            section.realSectionId
          );
        }
        if (mapping.size === 0) continue;
        remapProvisionalExpertSectionFileProposals(
          conversation,
          proposal.runId,
          proposal.workspaceId,
          mapping
        );
      }
    }
  }

  function pauseDependentProvisionalFileProposals(
    conversation: AgentConversationController,
    runId: string,
    provisionalSectionIds: readonly string[],
    message: string
  ): void {
    const provisionalSet = new Set(provisionalSectionIds);
    for (const proposal of conversation.listEditProposals(runId)) {
      if (!proposal.provisionalExpertSection) continue;
      const parsed = parseCatalogDraftDocumentId(proposal.documentId);
      if (
        !parsed ||
        !provisionalSet.has(parsed.sectionId) ||
        !isUnsettledProposalStatus(proposal.status)
      ) {
        continue;
      }
      conversation.updateEditProposal(runId, proposal.id, {
        status: "pending",
        statusMessage: message
      });
    }
  }

  function conflictDependentProvisionalFileProposals(
    conversation: AgentConversationController,
    runId: string,
    provisionalSectionIds: readonly string[],
    message: string
  ): void {
    const provisionalSet = new Set(provisionalSectionIds);
    conflictMatchingProposals(conversation, runId, message, true, (proposal) =>
      Boolean(
        proposal.provisionalExpertSection &&
        [...provisionalSet].some(
          (sectionId) =>
            proposal.documentId === catalogDraftBodyDocumentId(sectionId) ||
            proposal.documentId ===
              catalogDraftCharacterStateDocumentId(sectionId)
        )
      )
    );
  }

  function autoApproveEditPriority(
    conversation: AgentConversationController,
    runId: string,
    proposalId: string
  ): number {
    const proposal = conversation.getEditProposal(runId, proposalId);
    if (!proposal) return 2;
    if (proposal.libraryStructureTarget) return 3;
    if (proposal.academicMutationTarget) {
      const target = proposal.academicMutationTarget;
      if (
        target.kind === "chapter-mutation" &&
        target.mutation.type === "create"
      )
        return 0;
      if (
        target.kind === "reference-card-create" ||
        (target.kind === "framework-stage-mutation" &&
          target.mutation.type === "create") ||
        (target.kind === "section-mutation" &&
          target.mutation.type === "create")
      ) {
        return 1;
      }
      return 2;
    }
    if (proposal.longWorldbuildingTarget?.file.operation === "create") return 0;
    if (
      proposal.longCharacterTarget?.files.every(
        ({ operation }) => operation === "create"
      )
    ) {
      return 0;
    }
    if (proposal.longWorldbuildingTarget) {
      return proposal.predecessorProposalId ? 1 : 2;
    }
    if (
      proposal.longCharacterTarget &&
      proposal.longCharacterTarget.files.some(
        ({ operation }) => operation !== "create"
      )
    ) {
      return proposal.predecessorProposalId ? 1 : 2;
    }
    if (proposal.longPlotDesignTarget) {
      return proposal.longPlotDesignTarget.review?.action === "create" &&
        !proposal.predecessorProposalId
        ? 0
        : proposal.predecessorProposalId
          ? 2
          : 1;
    }
    if (proposal.longDraftTarget) {
      return proposal.predecessorProposalId ? 1 : 2;
    }
    return 2;
  }

  function draftSectionCreationOperationId(
    proposal: AgentEditProposal
  ): string {
    return [
      "agent-draft-sections",
      proposal.proposedRevision,
      proposal.runId.slice(-120),
      proposal.id.slice(-240)
    ].join(":");
  }

  function latestProposalForLane(
    conversation: AgentConversationController,
    runId: string,
    laneId: string
  ): AgentEditProposal | undefined {
    return latestAgentEditProposalInLane(
      conversation.listEditProposals(runId),
      laneId
    );
  }

  function blockedAgentEditLaneMessage(
    proposal: AgentEditProposal | undefined
  ): string | undefined {
    if (proposal?.status === "rejected") {
      return t(
        "proposalCoordinator.anEarlierEditWasRejectedThisChangeIsBlocked"
      );
    }
    if (proposal?.status === "conflict") {
      return t(
        "proposalCoordinator.anEarlierEditHasConflictsThisSubsequentChangeIs"
      );
    }
    return undefined;
  }

  function awaitsPredecessor(
    existing: AgentEditProposal | undefined,
    coalescesExisting: boolean
  ): boolean {
    return Boolean(
      existing && !coalescesExisting && existing.status !== "accepted"
    );
  }

  /** One notice per lane when an automatic edit waits for the user's text. */
  function notifyAutomaticEditPaused(
    existing: AgentEditProposal | undefined,
    runApprovalMode: AgentApprovalMode,
    title: string
  ): void {
    if (existing?.staleBase || runApprovalMode !== "auto-approve") return;
    uiMessage.warning(
      t("proposalCoordinator.userEditedAgentTarget", { title })
    );
  }

  function isShortOrScriptAgentEdit(proposal: AgentEditProposal): boolean {
    if (proposal.libraryTarget) return false;
    const book = catalogBook(proposal.workspaceId);
    return book?.bookType === "short" || book?.bookType === "script";
  }

  function canReviewAgentEditDuringRun(proposal: AgentEditProposal): boolean {
    return (
      Boolean(proposal.writingContextTarget) ||
      Boolean(proposal.manualRevisionExperienceTarget) ||
      Boolean(proposal.libraryStructureTarget) ||
      Boolean(proposal.wemediaMutationTarget) ||
      Boolean(proposal.academicMutationTarget) ||
      Boolean(proposal.libraryTarget) ||
      Boolean(proposal.longWorldbuildingTarget) ||
      Boolean(proposal.longCharacterTarget) ||
      Boolean(proposal.longPlotDesignTarget) ||
      Boolean(proposal.longDraftTarget) ||
      isShortOrScriptAgentEdit(proposal)
    );
  }

  function blockLaterAgentEditGenerations(
    conversation: AgentConversationController,
    rejected: AgentEditProposal
  ): void {
    const laneId = rejected.laneId ?? rejected.id;
    const generation = rejected.generation ?? 1;
    conflictMatchingProposals(
      conversation,
      rejected.runId,
      t(
        "proposalCoordinator.anEarlierManuscriptEditWasRejectedThisSubsequentEdit"
      ),
      false,
      (candidate) =>
        candidate.id !== rejected.id &&
        (candidate.laneId ?? candidate.id) === laneId &&
        (candidate.generation ?? 1) > generation
    );
  }

  function commitStagedProposal(options: {
    conversation: AgentConversationController;
    sessionId: string;
    runId: string;
    workspaceId: string;
    stageId: AgentEditProposal["stageId"];
    documentId: string;
    proposalId: string;
    laneId: string;
    generation: number;
    approvalMode: AgentApprovalMode;
    runApprovalMode: AgentApprovalMode;
    title: string;
    summary: string;
    toolCallIds: string[];
    diff: ReturnType<typeof buildAgentTextDiff>;
    proposedText: string;
    noChanges: boolean;
    noChangesMessage?: string | undefined;
    timestamp: string;
    createdAt?: string | undefined;
    sourceBaseRevision?: string | undefined;
    baseRevision?: string | undefined;
    proposedRevision?: string | undefined;
    predecessorProposalId?: string | undefined;
    staleBase?: AgentEditProposal["staleBase"] | undefined;
    staleNotifyExisting?: AgentEditProposal | undefined;
    extra?: Partial<AgentEditProposal> | undefined;
  }): AgentEditProposal {
    const proposal: AgentEditProposal = {
      id: options.proposalId,
      laneId: options.laneId,
      generation: options.generation,
      approvalMode: options.staleBase
        ? "request-approval"
        : options.approvalMode,
      ...(options.staleBase ? { staleBase: options.staleBase } : {}),
      ...(options.sourceBaseRevision !== undefined
        ? { sourceBaseRevision: options.sourceBaseRevision }
        : {}),
      ...(options.predecessorProposalId
        ? { predecessorProposalId: options.predecessorProposalId }
        : {}),
      runId: options.runId,
      workspaceId: options.workspaceId,
      stageId: options.stageId,
      documentId: options.documentId,
      title: options.title,
      summary: options.summary,
      status: options.noChanges ? "accepted" : "pending",
      ...(options.baseRevision !== undefined
        ? { baseRevision: options.baseRevision }
        : {}),
      ...(options.proposedRevision !== undefined
        ? { proposedRevision: options.proposedRevision }
        : {}),
      ...(options.noChanges ? {} : { proposedText: options.proposedText }),
      toolCallIds: options.toolCallIds,
      additions: options.diff.additions,
      deletions: options.diff.deletions,
      hunks: options.diff.hunks,
      ...(options.diff.truncated ? { truncated: true } : {}),
      ...(options.noChanges && options.noChangesMessage
        ? { statusMessage: options.noChangesMessage }
        : {}),
      createdAt: options.createdAt ?? options.timestamp,
      updatedAt: options.timestamp,
      ...options.extra
    };
    options.conversation.upsertEditProposal(options.runId, proposal);
    if (options.staleBase) {
      notifyAutomaticEditPaused(
        options.staleNotifyExisting,
        options.runApprovalMode,
        options.title
      );
    } else if (
      !options.noChanges &&
      options.runApprovalMode === "auto-approve"
    ) {
      queueAgentEdit(
        options.conversation,
        options.sessionId,
        options.runId,
        proposal.id,
        true,
        true
      );
    }
    return proposal;
  }

  function stageOneShotProposal(
    event: WorkspaceEditorMutationEvent,
    sourceConversation: AgentConversationController,
    runApprovalMode: AgentApprovalMode,
    options: {
      stageId: AgentEditProposal["stageId"];
      documentId: string;
      title: string;
      proposedText: string;
      diff: ReturnType<typeof buildAgentTextDiff>;
      dedupeByIdOnly?: boolean;
      extra: Partial<AgentEditProposal>;
    }
  ): void {
    const proposalId = agentEditProposalId(
      event.payload.runId,
      event.payload.workspaceId,
      options.stageId,
      options.documentId
    );
    const existing = sourceConversation.getEditProposal(
      event.payload.runId,
      proposalId
    );
    if (
      options.dedupeByIdOnly
        ? Boolean(existing)
        : Boolean(existing?.toolCallIds.includes(event.payload.toolCallId))
    ) {
      return;
    }
    commitStagedProposal({
      conversation: sourceConversation,
      sessionId: event.payload.sessionId,
      runId: event.payload.runId,
      workspaceId: event.payload.workspaceId,
      stageId: options.stageId,
      documentId: options.documentId,
      proposalId,
      laneId: proposalId,
      generation: 1,
      approvalMode: runApprovalMode,
      runApprovalMode,
      title: options.title,
      summary: event.payload.summary,
      toolCallIds: [event.payload.toolCallId],
      diff: options.diff,
      proposedText: options.proposedText,
      noChanges: false,
      timestamp: event.timestamp,
      sourceBaseRevision: event.payload.baseRevision,
      baseRevision: event.payload.baseRevision,
      proposedRevision: createShortWorkspaceContentRevision(
        options.proposedText
      ),
      extra: options.extra
    });
  }

  function stageTextMutationProposal(
    event: WorkspaceEditorMutationEvent,
    sourceConversation: AgentConversationController,
    runApprovalMode: AgentApprovalMode,
    options: {
      laneDocumentId: string;
      documentId: string;
      title: string;
      resolveMutationBaseText: (
        existing: AgentEditProposal | undefined
      ) => string;
      resolveDiffBaseText: (
        existing: AgentEditProposal | undefined,
        mutationBaseText: string
      ) => string;
      noChangesBaseline?: string;
      staleCheckTarget?: { id: string; content: string };
      discardSnapshotTarget?: {
        beforeText: (mutationBaseText: string) => string;
        beforeTitle: string;
      };
      markExistingConflictOnMutationError: "always" | "if-active" | "never";
      extra?: Partial<AgentEditProposal>;
    }
  ): void {
    const laneId = agentEditProposalId(
      event.payload.runId,
      event.payload.workspaceId,
      event.payload.stageId,
      options.laneDocumentId
    );
    const existing = latestProposalForLane(
      sourceConversation,
      event.payload.runId,
      laneId
    );
    if (existing?.toolCallIds.includes(event.payload.toolCallId)) return;
    const blockedMessage = blockedAgentEditLaneMessage(existing);
    if (blockedMessage) {
      sourceConversation.markToolConflict(
        event.payload.runId,
        event.payload.toolCallId,
        blockedMessage
      );
      return;
    }

    const mutationBase = options.resolveMutationBaseText(existing);
    const resolvedMutation = resolveAgentEditorMutationText(
      mutationBase,
      event.payload
    );
    if ("error" in resolvedMutation) {
      const shouldMarkConflict =
        existing &&
        (options.markExistingConflictOnMutationError === "always" ||
          (options.markExistingConflictOnMutationError === "if-active" &&
            (existing.status === "pending" || existing.status === "error")));
      if (shouldMarkConflict) {
        sourceConversation.updateEditProposal(
          event.payload.runId,
          existing.id,
          {
            status: "conflict",
            statusMessage: resolvedMutation.error,
            updatedAt: event.timestamp
          }
        );
      }
      failToolStaging(sourceConversation, event, resolvedMutation.error);
      return;
    }

    const proposedText = resolvedMutation.text;
    const proposedRevision = createShortWorkspaceContentRevision(proposedText);
    const diff = buildAgentTextDiff(
      options.resolveDiffBaseText(existing, mutationBase),
      proposedText
    );
    const identity = resolveAgentEditProposalGeneration(laneId, existing);
    const applyBaseRevision = identity.coalescesExisting
      ? (existing!.baseRevision ?? event.payload.baseRevision)
      : (existing?.proposedRevision ?? event.payload.baseRevision);
    const noChanges =
      options.noChangesBaseline !== undefined &&
      proposedRevision ===
        createShortWorkspaceContentRevision(options.noChangesBaseline) &&
      (!existing ||
        existing.status === "accepted" ||
        identity.coalescesExisting);
    // A base taken from an unlanded predecessor is checked once it lands.
    const staleBase =
      !options.staleCheckTarget ||
      noChanges ||
      awaitsPredecessor(existing, identity.coalescesExisting)
        ? undefined
        : stagedStaleBase(
            existing,
            options.staleCheckTarget.content,
            applyBaseRevision,
            event.timestamp,
            agentWrittenRevisions.get(options.staleCheckTarget.id)
          );
    commitStagedProposal({
      conversation: sourceConversation,
      sessionId: event.payload.sessionId,
      runId: event.payload.runId,
      workspaceId: event.payload.workspaceId,
      stageId: event.payload.stageId,
      documentId: options.documentId,
      proposalId: identity.id,
      laneId,
      generation: identity.generation,
      approvalMode: runApprovalMode,
      runApprovalMode,
      title: options.title,
      summary: event.payload.summary,
      toolCallIds: [
        ...new Set([
          ...(identity.coalescesExisting ? (existing?.toolCallIds ?? []) : []),
          event.payload.toolCallId
        ])
      ],
      diff,
      proposedText,
      noChanges,
      noChangesMessage: t(
        "proposalCoordinator.theTextHasNotChangedNoSaveIsNeeded"
      ),
      timestamp: event.timestamp,
      createdAt:
        identity.coalescesExisting && existing
          ? existing.createdAt
          : event.timestamp,
      sourceBaseRevision: event.payload.baseRevision,
      baseRevision: applyBaseRevision,
      proposedRevision,
      predecessorProposalId: identity.predecessorProposalId,
      staleBase,
      staleNotifyExisting: existing,
      extra: {
        ...(options.discardSnapshotTarget
          ? {
              discardSnapshot: textEditDiscardSnapshot(
                existing,
                identity.coalescesExisting,
                options.discardSnapshotTarget.beforeText(mutationBase),
                options.discardSnapshotTarget.beforeTitle
              )
            }
          : {}),
        ...options.extra
      }
    });
  }

  async function acceptCharacterStructureProposal(
    conversation: AgentConversationController,
    request: AgentEditReviewRequest,
    proposal: AgentEditProposal,
    automatic: boolean,
    reserved = false
  ): Promise<void> {
    if (isProposalSettledOrUnreserved(proposal, reserved)) return;
    const target = proposal.characterStructureTarget;
    const book = catalogBook(proposal.workspaceId);
    const currentApi = api();
    if (!target || !book || !currentApi) {
      failProposal(
        conversation,
        request,
        "conflict",
        t(
          "proposalCoordinator.theTargetCharacterStructureIsUnavailableThisChangeCannot"
        )
      );
      return;
    }
    const createdItemId =
      target.mutation.type === "createItem"
        ? target.mutation.itemId
        : undefined;
    if (target.mutation.type === "createItem" && !createdItemId) {
      failProposal(
        conversation,
        request,
        "error",
        t("proposalCoordinator.characterCreationIsMissingAStableEntryIdOrdered")
      );
      return;
    }
    await runWorkspaceAcceptTransaction({
      conversation,
      request,
      proposal,
      automatic,
      acceptingMessage: automatic
        ? t("proposalCoordinator.automaticallySavingCharacterStructure")
        : t("proposalCoordinator.savingCharacterStructure"),
      fallbackErrorMessage: t(
        "proposalCoordinator.failedToSaveCharacterStructureChanges"
      ),
      execute: async () => {
        const updatedBook = await currentApi.catalog.mutateCharacterStructure({
          bookId: proposal.workspaceId,
          baseProjectRevision: book.projectRevision ?? 0,
          force: true,
          mutation: target.mutation
        });
        if (
          target.mutation.type === "createItem" &&
          target.initialContent?.trim()
        ) {
          await saveCreatedCharacterContent(currentApi.catalog, {
            versionOrigin: conversationVersionOrigin(
              conversation,
              proposal.runId,
              proposal.summary
            ),
            bookId: proposal.workspaceId,
            itemId: createdItemId!,
            currentContent:
              updatedBook.documents.find(({ id }) => id === createdItemId)
                ?.content ?? "",
            content: target.initialContent
          });
        }
        await loadCatalogSnapshot();
        const createdDocument = createdItemId
          ? documents.value.find(
              (document) =>
                document.workspaceId === proposal.workspaceId &&
                document.catalogDocumentId === createdItemId
            )
          : undefined;
        if (createdItemId && !createdDocument) {
          throw new Error(
            t("proposalCoordinator.characterEntryCreatedButItsFileCouldNotBe")
          );
        }
        if (createdDocument) {
          await loadProposalDocument(context, createdDocument);
        }
        conversation.updateEditProposal(request.runId, request.proposalId, {
          status: "accepted",
          proposedText: undefined,
          ...(updatedBook.projectRevision === undefined
            ? {}
            : {
                discardSnapshot: {
                  ...proposal.discardSnapshot,
                  appliedProjectRevision: updatedBook.projectRevision
                }
              }),
          statusMessage: automatic
            ? t(
                "proposalCoordinator.characterStructureChangesAutomaticallyApprovedAndSaved"
              )
            : t("proposalCoordinator.characterStructureChangesSavedLocally")
        });
        if (!automatic) {
          uiMessage.success(
            t("proposalCoordinator.characterStructureChangesSaved")
          );
        }
      }
    });
  }

  function resumeRecoveredAutomaticAgentEdits(
    conversationsToScan: readonly AgentConversationController[] = allConversations()
  ): void {
    if (!catalogSnapshot.value) return;
    for (const conversation of conversationsToScan) {
      restoreAcceptedDraftSectionCreationMappings(conversation);
    }
    for (const conversation of conversationsToScan) {
      for (const message of conversation.messages.value) {
        for (const proposal of message.editProposals ?? []) {
          if (
            proposal.approvalMode !== "auto-approve" ||
            proposal.status !== "pending" ||
            proposal.staleBase !== undefined ||
            (conversation.isBusy.value &&
              !canReviewAgentEditDuringRun(proposal)) ||
            (proposal.libraryStructureTarget &&
              !savesLibraryStructureNow(conversation, proposal))
          ) {
            continue;
          }
          queueAgentEdit(
            conversation,
            conversation.sessionId.value,
            proposal.runId,
            proposal.id,
            true,
            true
          );
        }
      }
    }
  }

  async function stageAgentEditProposal(
    event: WorkspaceEditorMutationEvent
  ): Promise<void> {
    authorizeProposalEvent(context, event);
    if (!rememberWorkspaceMutationEvent(event.id)) return;
    const sourceConversation = resolveShortProposalConversation(context, event);
    if (!sourceConversation) return;
    const runApprovalMode = resolveProposalApprovalMode(
      sourceConversation,
      event
    );

    const mutationTarget = event.payload.mutationTarget;
    if (
      plotStructureProposalLane.stage(
        event,
        sourceConversation,
        runApprovalMode
      )
    ) {
      return;
    }
    if (mutationTarget?.kind === "character-structure") {
      const book = catalogBook(event.payload.workspaceId);
      if (
        !book ||
        book.bookType === "wemedia" ||
        book.bookType === "academic" ||
        book.characterStructure.format !== "list"
      ) {
        failToolStaging(
          sourceConversation,
          event,
          t(
            "proposalCoordinator.theCurrentCharacterStructureIsNotListBasedThis"
          )
        );
        return;
      }
      const source = mutationTarget.mutation;
      const currentUpdatedItem =
        source.type === "updateItem"
          ? book.characterStructure.items.find(({ id }) => id === source.itemId)
          : undefined;
      const previousItemTitle =
        currentUpdatedItem?.title ??
        (source.type === "updateItem" ? source.previousTitle : undefined);
      const mutation: CharacterStructureMutation =
        source.type === "createItem"
          ? {
              type: "createItem",
              title: source.title,
              itemId: source.provisionalItemId
            }
          : source.type === "updateItem"
            ? { type: "updateItem", itemId: source.itemId, title: source.title }
            : source.type === "moveItem"
              ? {
                  type: "moveItem",
                  itemId: source.itemId,
                  direction: source.direction
                }
              : { type: "deleteItem", itemId: source.itemId };
      const beforeText =
        source.type === "deleteItem"
          ? source.deletedText
          : source.type === "updateItem"
            ? previousItemTitle!
            : "";
      const afterText =
        source.type === "deleteItem"
          ? ""
          : source.type === "updateItem" || source.type === "createItem"
            ? source.title
            : event.payload.text;
      stageOneShotProposal(event, sourceConversation, runApprovalMode, {
        stageId: "character_design",
        documentId: `character-structure:${event.payload.toolCallId}`,
        title:
          source.type === "createItem"
            ? t("proposalCoordinator.createCharacterEntry", {
                title: source.title
              })
            : source.type === "updateItem"
              ? t("proposalCoordinator.renameCharacter", {
                  previousItemTitle: previousItemTitle ?? "",
                  title: source.title
                })
              : source.type === "moveItem"
                ? t("proposalCoordinator.characterEntry", {
                    value:
                      source.direction === "up"
                        ? t("proposalCoordinator.moveUp")
                        : t("proposalCoordinator.moveDown"),
                    title: source.title
                  })
                : t("proposalCoordinator.deleteCharacterEntry", {
                    title: source.title
                  }),
        proposedText: afterText,
        diff: buildAgentTextDiff(beforeText, afterText),
        dedupeByIdOnly: true,
        extra: {
          ...(source.type === "updateItem"
            ? {
                discardSnapshot: {
                  beforeText: previousItemTitle!,
                  beforeTitle: previousItemTitle!
                }
              }
            : {}),
          characterStructureTarget: {
            mutation,
            ...(mutationTarget.initialContent
              ? { initialContent: mutationTarget.initialContent }
              : {})
          }
        }
      });
      return;
    }
    if (mutationTarget?.kind === "expert-draft-section-creation") {
      const { directory, book } = findDraftDirectoryAndBook(
        event.payload.workspaceId
      );
      if (!directory || !book) {
        failToolStaging(
          sourceConversation,
          event,
          t(
            "proposalCoordinator.theManuscriptDirectoryIsUnavailableChapterCreationWasNot"
          )
        );
        return;
      }
      const proposedText = mutationTarget.sections.some(
        (section) => section.bodyContent || section.characterStateContent
      )
        ? mutationTarget.sections
            .map((section) =>
              [
                section.title,
                section.wordCountRequirement &&
                  `${t("proposalCoordinator.lengthTarget")} · ${section.wordCountRequirement}`,
                section.bodyContent &&
                  `${t("catalogWorkspace.manuscript")}\n${section.bodyContent}`,
                section.characterStateContent &&
                  `${t("catalogWorkspace.characterState")}\n${section.characterStateContent}`
              ]
                .filter(Boolean)
                .join("\n")
            )
            .join("\n\n")
        : event.payload.text;
      stageOneShotProposal(event, sourceConversation, runApprovalMode, {
        stageId: "draft",
        documentId: `draft-section-creation:${event.payload.toolCallId}`,
        title: t("proposalCoordinator.createBlankChapters", {
          length: mutationTarget.sections.length
        }),
        proposedText,
        diff: buildAgentTextDiff("", proposedText),
        extra: {
          draftSectionCreationTarget: {
            createWithContents: true,
            sections: mutationTarget.sections.map((section) => ({
              title: section.title,
              wordCountRequirement: section.wordCountRequirement,
              provisionalSectionId: section.provisionalSectionId,
              ...(section.bodyContent === undefined
                ? {}
                : { bodyContent: section.bodyContent }),
              ...(section.characterStateContent === undefined
                ? {}
                : { characterStateContent: section.characterStateContent })
            })),
            ...(mutationTarget.afterSectionId
              ? { afterSectionId: mutationTarget.afterSectionId }
              : {})
          }
        }
      });
      return;
    }

    if (mutationTarget?.kind === "expert-draft-section-rename") {
      const { directory, book } = findDraftDirectoryAndBook(
        event.payload.workspaceId
      );
      const sectionId = resolveProvisionalExpertSectionId(
        event.payload.runId,
        event.payload.workspaceId,
        mutationTarget.sectionId
      );
      const creation =
        mutationTarget.change &&
        isProvisionalExpertDraftSectionId(sectionId) &&
        findPendingDraftSectionCreationForProvisional(
          sourceConversation,
          event.payload.runId,
          sectionId
        );
      const section = directory?.sections.find(
        (candidate) => candidate.id === sectionId
      );
      if (!directory || !book || (!section && !creation)) {
        failToolStaging(
          sourceConversation,
          event,
          t(
            "proposalCoordinator.theTargetChapterIsUnavailableRenamingWasNotSubmitted"
          )
        );
        return;
      }
      const change = mutationTarget.change;
      const fieldLabel =
        change?.field === "afterSectionId"
          ? t("proposalCoordinator.sectionPosition")
          : t("proposalCoordinator.lengthTarget");
      const describeValue = (value: string | null) =>
        change?.field === "afterSectionId"
          ? value === null
            ? t("proposalCoordinator.firstPosition")
            : t("proposalCoordinator.afterSection", {
                title:
                  directory.sections.find((item) => item.id === value)?.title ??
                  value
              })
          : value || t("proposalCoordinator.unsetTarget");
      stageOneShotProposal(event, sourceConversation, runApprovalMode, {
        stageId: "draft",
        documentId: `draft-section-rename:${event.payload.toolCallId}`,
        title: change
          ? `${mutationTarget.title} · ${fieldLabel}`
          : t("proposalCoordinator.renameChapter", {
              previousTitle: mutationTarget.previousTitle,
              title: mutationTarget.title
            }),
        proposedText: event.payload.text,
        diff: change
          ? buildAgentTextDiff(
              describeValue(change.before),
              describeValue(change.after)
            )
          : buildAgentTextDiff(
              mutationTarget.previousTitle,
              mutationTarget.title
            ),
        extra: {
          draftSectionRenameTarget: {
            ...(change ? { change } : {}),
            sectionId: mutationTarget.sectionId,
            previousTitle: mutationTarget.previousTitle,
            title: mutationTarget.title
          }
        }
      });
      return;
    }

    if (mutationTarget?.kind === "expert-draft-section-deletion") {
      const { directory, book } = findDraftDirectoryAndBook(
        event.payload.workspaceId
      );
      const section = directory?.sections.find(
        (candidate) => candidate.id === mutationTarget.sectionId
      );
      const draftUnit =
        directory?.workspaceType === "script" || book?.bookType === "script"
          ? t("workspaceResourceCoordinator.episode")
          : t("proposalCoordinator.chapter");
      if (!directory || !book || !section) {
        failToolStaging(
          sourceConversation,
          event,
          t(
            "proposalCoordinator.theTargetIsUnavailableDeletingTheWasNotSubmitted",
            { draftUnit, draftUnit2: draftUnit }
          )
        );
        return;
      }
      stageOneShotProposal(event, sourceConversation, runApprovalMode, {
        stageId: "draft",
        documentId: `draft-section-deletion:${event.payload.toolCallId}`,
        title: t("proposalCoordinator.delete", {
          draftUnit,
          title: mutationTarget.title
        }),
        proposedText: event.payload.text,
        diff: buildAgentTextDiff(mutationTarget.title, ""),
        extra: {
          draftSectionDeletionTarget: {
            sectionId: mutationTarget.sectionId,
            title: mutationTarget.title
          }
        }
      });
      return;
    }

    if (mutationTarget?.kind === "writing-context") {
      const book = catalogBook(event.payload.workspaceId);
      if (
        !book ||
        book.bookType === "wemedia" ||
        book.bookType === "academic"
      ) {
        failToolStaging(
          sourceConversation,
          event,
          t(
            "proposalCoordinator.theTargetManuscriptIsNotWritableThisAgentChange"
          )
        );
        return;
      }
      const currentApi = api();
      if (!currentApi) {
        failToolStaging(
          sourceConversation,
          event,
          t("short.theDesktopFileServiceIsUnavailable")
        );
        return;
      }
      let currentContent = "";
      try {
        const result = await currentApi.catalog.readWritingContext({
          bookId: event.payload.workspaceId
        });
        currentContent = result.content;
      } catch (error) {
        if (proposalQueue.isDisposed()) return;
        failToolStaging(
          sourceConversation,
          event,
          formatError(
            error,
            t("proposalCoordinator.failedToReadWritingContext")
          ),
          "error"
        );
        return;
      }
      if (
        proposalQueue.isDisposed() ||
        !isShortProposalConversationActive(
          context,
          sourceConversation,
          event.payload.sessionId
        )
      ) {
        return;
      }
      const writingContextId = `writing-context:${event.payload.workspaceId}`;
      const writingContextTitle = t("proposalCoordinator.writingContext");
      stageTextMutationProposal(event, sourceConversation, runApprovalMode, {
        laneDocumentId: writingContextId,
        documentId: writingContextId,
        title: writingContextTitle,
        resolveMutationBaseText: (existing) =>
          existing?.proposedText !== undefined
            ? existing.proposedText
            : currentContent,
        resolveDiffBaseText: () => currentContent,
        noChangesBaseline: currentContent,
        staleCheckTarget: {
          id: writingContextId,
          content: currentContent
        },
        discardSnapshotTarget: {
          beforeText: () => currentContent,
          beforeTitle: writingContextTitle
        },
        markExistingConflictOnMutationError: "if-active",
        extra: {
          writingContextTarget: { bookId: event.payload.workspaceId }
        }
      });
      return;
    }

    const expectedDraftFileKind =
      mutationTarget?.kind === "expert-draft-file" &&
      mutationTarget.fileKind === "characterState"
        ? "character-state"
        : mutationTarget?.kind === "expert-draft-file"
          ? mutationTarget.fileKind
          : undefined;
    let target = findLiveWorkspaceDocument((document) =>
      mutationTarget?.kind === "character-file"
        ? document.catalogDocumentId === mutationTarget.documentId &&
          document.workspaceId === event.payload.workspaceId &&
          document.stageId === "character_design"
        : mutationTarget?.kind === "expert-draft-file"
          ? (document.id === mutationTarget.documentId ||
              document.catalogDocumentId === mutationTarget.documentId) &&
            document.workspaceId === event.payload.workspaceId &&
            document.stageId === "draft" &&
            document.expertSectionId === mutationTarget.sectionId &&
            document.draftFileKind === expectedDraftFileKind
          : document.workspaceId === event.payload.workspaceId &&
            document.stageId === event.payload.stageId &&
            document.draftFileKind === undefined
    );
    if (target && !target.readOnly && target.catalogContentLoaded === false) {
      try {
        target = await loadProposalDocument(context, target);
      } catch (error) {
        if (proposalQueue.isDisposed()) return;
        failToolStaging(
          sourceConversation,
          event,
          formatError(
            error,
            t(
              "workspaceResourceCoordinator.failedToReadTheManuscriptSelectItAgainAnd"
            )
          ),
          "error"
        );
        return;
      }
      if (
        proposalQueue.isDisposed() ||
        !isShortProposalConversationActive(
          context,
          sourceConversation,
          event.payload.sessionId
        )
      ) {
        return;
      }
    }

    if (
      (!target || target.readOnly) &&
      mutationTarget?.kind === "expert-draft-file" &&
      isProvisionalExpertDraftSectionId(mutationTarget.sectionId)
    ) {
      const creation = findPendingDraftSectionCreationForProvisional(
        sourceConversation,
        event.payload.runId,
        mutationTarget.sectionId
      );
      const realSectionId = resolveProvisionalExpertSectionId(
        event.payload.runId,
        event.payload.workspaceId,
        mutationTarget.sectionId
      );
      const stagingMode = resolveProvisionalWriteStagingMode({
        hasPendingCreation: Boolean(creation),
        provisionalSectionId: mutationTarget.sectionId,
        resolvedSectionId: realSectionId
      });

      // Mid-run accept already landed the chapter: keep staging on the same
      // provisional-keyed proposal id, but validate/write against the real file.
      if (stagingMode === "mapped-real") {
        const realTarget = findLiveWorkspaceDocument(
          (document) =>
            document.workspaceId === event.payload.workspaceId &&
            document.stageId === "draft" &&
            document.expertSectionId === realSectionId &&
            document.draftFileKind === expectedDraftFileKind
        );
        if (!realTarget || realTarget.readOnly) {
          failToolStaging(
            sourceConversation,
            event,
            t("proposalCoordinator.theTargetChapterHasNotBeenCreatedOrIs")
          );
          return;
        }
        stageTextMutationProposal(event, sourceConversation, runApprovalMode, {
          laneDocumentId: mutationTarget.documentId,
          documentId: realTarget.id,
          title: realTarget.title,
          resolveMutationBaseText: (existing) =>
            existing?.proposedText !== undefined
              ? existing.proposedText
              : realTarget.content,
          resolveDiffBaseText: () => realTarget.content,
          noChangesBaseline: realTarget.content,
          staleCheckTarget: { id: realTarget.id, content: realTarget.content },
          discardSnapshotTarget: {
            beforeText: () => realTarget.content,
            beforeTitle: realTarget.title
          },
          markExistingConflictOnMutationError: "always",
          extra: { provisionalExpertSection: false }
        });
        return;
      }

      if (stagingMode === "unavailable" || !creation) {
        failToolStaging(
          sourceConversation,
          event,
          t("proposalCoordinator.theTargetChapterHasNotBeenCreatedOrIs")
        );
        return;
      }
      const sectionTitle =
        creation.draftSectionCreationTarget?.sections.find(
          (section) => section.provisionalSectionId === mutationTarget.sectionId
        )?.title ?? t("proposalCoordinator.newChapter");
      const provisionalTitle =
        mutationTarget.fileKind === "characterState"
          ? t("proposalCoordinator.characterState", { sectionTitle })
          : sectionTitle;
      stageTextMutationProposal(event, sourceConversation, runApprovalMode, {
        laneDocumentId: mutationTarget.documentId,
        documentId: mutationTarget.documentId,
        title: provisionalTitle,
        resolveMutationBaseText: (existing) => existing?.proposedText ?? "",
        resolveDiffBaseText: (_existing, baseText) => baseText,
        noChangesBaseline: "",
        markExistingConflictOnMutationError: "always",
        extra: { provisionalExpertSection: true }
      });
      return;
    }

    if (
      (!target || target.readOnly) &&
      mutationTarget?.kind === "character-file" &&
      mutationTarget.itemId
    ) {
      const creation = findPendingCharacterCreationForProvisional(
        sourceConversation,
        event.payload.runId,
        mutationTarget.itemId
      );
      const creationMutation = creation?.characterStructureTarget?.mutation;
      if (!creation || creationMutation?.type !== "createItem") {
        failToolStaging(
          sourceConversation,
          event,
          t("proposalCoordinator.theTargetCharacterEntryHasNotBeenCreatedOr")
        );
        return;
      }
      const futureDocumentId = [
        "catalog",
        "book-document",
        encodeURIComponent(event.payload.workspaceId),
        encodeURIComponent(mutationTarget.itemId)
      ].join(":");
      stageTextMutationProposal(event, sourceConversation, runApprovalMode, {
        laneDocumentId: futureDocumentId,
        documentId: futureDocumentId,
        title: creationMutation.title,
        resolveMutationBaseText: (existing) =>
          existing?.proposedText ??
          creation.characterStructureTarget?.initialContent ??
          "",
        resolveDiffBaseText: (_existing, baseText) => baseText,
        discardSnapshotTarget: {
          beforeText: (baseText) => baseText,
          beforeTitle: creationMutation.title
        },
        markExistingConflictOnMutationError: "never",
        extra: { provisionalCharacterItemId: mutationTarget.itemId }
      });
      return;
    }

    if (!target || target.readOnly) {
      failToolStaging(
        sourceConversation,
        event,
        t("proposalCoordinator.theTargetManuscriptIsNotWritableThisAgentChange")
      );
      return;
    }

    const writableTarget = target;
    stageTextMutationProposal(event, sourceConversation, runApprovalMode, {
      laneDocumentId: writableTarget.id,
      documentId: writableTarget.id,
      title: writableTarget.title,
      resolveMutationBaseText: (existing) =>
        event.payload.mutationTarget && existing?.proposedText !== undefined
          ? existing.proposedText
          : writableTarget.content,
      resolveDiffBaseText: () => writableTarget.content,
      noChangesBaseline: writableTarget.content,
      staleCheckTarget: {
        id: writableTarget.id,
        content: writableTarget.content
      },
      discardSnapshotTarget: {
        beforeText: () => writableTarget.content,
        beforeTitle: writableTarget.title
      },
      markExistingConflictOnMutationError: "if-active"
    });
  }

  type LongProposalStagingEvent =
    | LongPlotDesignMutationEvent
    | LongWorldbuildingFileMutationEvent
    | LongCharacterFileMutationEvent
    | LongDraftMutationEvent;

  function resolveAuthorizedLongStagingContext(
    event: LongProposalStagingEvent
  ): AgentConversationController | undefined {
    authorizeProposalEvent(context, event);
    if (!rememberWorkspaceMutationEvent(event.id)) return undefined;
    return resolveLongProposalConversation(context, event);
  }

  function stageLongProposal(
    event: LongProposalStagingEvent,
    sourceConversation: AgentConversationController,
    options: {
      stageId:
        | "long-plot-design"
        | "long-worldbuilding"
        | "long-character"
        | "long-draft";
      laneDocumentId: string;
      documentId: string;
      title: string;
      proposedText: string;
      diff: ReturnType<typeof buildAgentTextDiff>;
      noChanges: boolean;
      noChangesMessage: string;
      predecessorCandidateId?: string | undefined;
      extra: Partial<AgentEditProposal>;
    }
  ):
    | {
        proposal: AgentEditProposal;
        existing: AgentEditProposal | undefined;
        runApprovalMode: AgentApprovalMode;
      }
    | undefined {
    const runApprovalMode = resolveProposalApprovalMode(
      sourceConversation,
      event
    );
    const workspaceId = `long:${event.payload.bookId}`;
    const laneId = agentEditProposalId(
      event.payload.runId,
      workspaceId,
      options.stageId,
      options.laneDocumentId
    );
    const existing = latestProposalForLane(
      sourceConversation,
      event.payload.runId,
      laneId
    );
    if (existing?.toolCallIds.includes(event.payload.toolCallId)) {
      return undefined;
    }
    const blockedMessage = blockedAgentEditLaneMessage(existing);
    if (blockedMessage) {
      sourceConversation.markToolConflict(
        event.payload.runId,
        event.payload.toolCallId,
        blockedMessage
      );
      return undefined;
    }
    const generation = existing ? (existing.generation ?? 1) + 1 : 1;
    const proposal = commitStagedProposal({
      conversation: sourceConversation,
      sessionId: event.payload.sessionId,
      runId: event.payload.runId,
      workspaceId,
      stageId: options.stageId,
      documentId: options.documentId,
      proposalId: agentEditProposalGenerationId(laneId, generation),
      laneId,
      generation,
      approvalMode: runApprovalMode,
      runApprovalMode,
      predecessorProposalId: existing?.id ?? options.predecessorCandidateId,
      title: options.title,
      summary: event.payload.summary,
      toolCallIds: [event.payload.toolCallId],
      diff: options.diff,
      proposedText: options.proposedText,
      noChanges: options.noChanges,
      noChangesMessage: options.noChangesMessage,
      timestamp: event.timestamp,
      extra: options.extra
    });
    return { proposal, existing, runApprovalMode };
  }

  function stageLongPlotDesignEditProposal(
    event: LongPlotDesignMutationEvent
  ): void {
    const sourceConversation = resolveAuthorizedLongStagingContext(event);
    if (!sourceConversation) return;
    const batch = LongWorkspaceOperationBatchSchema.parse(event.payload.batch);
    const review =
      event.payload.review ?? deriveLongMutationReviewFromBatch(batch);
    const laneDocumentId = review?.targetKey ?? "plot-design";
    const prerequisites = findSameRunLongPrerequisites(
      sourceConversation.listEditProposals(event.payload.runId),
      batch
    );
    if (
      prerequisites.some(
        (candidate) =>
          candidate.status === "rejected" || candidate.status === "conflict"
      )
    ) {
      sourceConversation.markToolConflict(
        event.payload.runId,
        event.payload.toolCallId,
        t("proposalCoordinator.anEarlierAgentEditCouldNotBeSavedThis")
      );
      return;
    }
    const activePrerequisite = [...prerequisites]
      .reverse()
      .find((candidate) => candidate.status !== "accepted");
    const noChanges =
      batch.operations.length === 0 &&
      Boolean(review?.content) &&
      review!.content!.operation !== "create" &&
      review!.content!.beforeText === review!.content!.afterText;
    const staged = stageLongProposal(event, sourceConversation, {
      stageId: "long-plot-design",
      laneDocumentId,
      documentId: laneDocumentId,
      title: review?.title ?? t("proposalCoordinator.plotDesignChanges"),
      proposedText: review?.content
        ? review.content.afterText
        : event.payload.summary,
      diff: longMutationProposalDiff(review),
      noChanges,
      noChangesMessage: t(
        "proposalCoordinator.theTextHasNotChangedNoSaveIsNeeded"
      ),
      predecessorCandidateId: activePrerequisite?.id,
      extra: {
        longPlotDesignTarget: {
          bookId: event.payload.bookId,
          batch,
          ...(review ? { review } : {})
        }
      }
    });
    if (
      !staged ||
      noChanges ||
      staged.runApprovalMode === "auto-approve" ||
      (staged.existing !== undefined &&
        staged.existing.status !== "accepted") ||
      activePrerequisite !== undefined
    ) {
      return;
    }
    const longApi = resolveLongWorkspaceApi();
    if (!longApi) return;
    void previewLongProposalImpact(
      longApi,
      event.payload.bookId,
      batch,
      staged.proposal.title
    )
      .then((expectedImpact) => {
        const current = sourceConversation.getEditProposal(
          event.payload.runId,
          staged.proposal.id
        );
        if (
          !current?.longPlotDesignTarget ||
          current.status !== "pending" ||
          current.userEditedText !== undefined ||
          current.longPlotDesignTarget.expectedImpact !== undefined
        ) {
          return;
        }
        sourceConversation.updateEditProposal(
          event.payload.runId,
          staged.proposal.id,
          {
            longPlotDesignTarget: {
              ...current.longPlotDesignTarget,
              expectedImpact
            }
          }
        );
      })
      .catch(() => undefined);
  }

  function stageLongWorldbuildingEditProposal(
    event: LongWorldbuildingFileMutationEvent
  ): void {
    const sourceConversation = resolveAuthorizedLongStagingContext(event);
    if (!sourceConversation) return;
    const file = event.payload.files[0];
    const batch = longWorldbuildingBatchForFile(event);
    if (!file || !batch) {
      failToolStaging(
        sourceConversation,
        event,
        t(
          "proposalCoordinator.worldbuildingFileToolsMustProduceOneIndependentFileChange"
        )
      );
      return;
    }
    const creationPredecessor =
      file.operation === "create"
        ? undefined
        : sourceConversation
            .listEditProposals(event.payload.runId)
            .find(
              (proposal) =>
                proposal.longWorldbuildingTarget?.file.fileId === file.fileId &&
                proposal.longWorldbuildingTarget.file.operation === "create" &&
                proposal.status !== "rejected" &&
                proposal.status !== "conflict"
            );
    stageLongProposal(event, sourceConversation, {
      stageId: "long-worldbuilding",
      laneDocumentId:
        file.operation === "create" ? `create:${file.fileId}` : file.fileId,
      documentId: file.fileId,
      title: file.title,
      proposedText: file.afterText,
      diff: buildAgentTextDiff(file.beforeText, file.afterText),
      noChanges:
        file.operation !== "create" && file.beforeText === file.afterText,
      noChangesMessage: t(
        "proposalCoordinator.theTextHasNotChangedNoSaveIsNeeded"
      ),
      predecessorCandidateId: creationPredecessor?.id,
      extra: {
        longWorldbuildingTarget: {
          bookId: event.payload.bookId,
          batch,
          file
        }
      }
    });
  }

  function stageLongCharacterEditProposal(
    event: LongCharacterFileMutationEvent
  ): void {
    const sourceConversation = resolveAuthorizedLongStagingContext(event);
    if (!sourceConversation) return;
    const files = event.payload.files;
    const batch = longCharacterBatchForFiles(event);
    if (!files.length || !batch) {
      failToolStaging(
        sourceConversation,
        event,
        t(
          "proposalCoordinator.characterFileToolsMustCreateOneCompleteCharacterOr"
        )
      );
      return;
    }
    const isCreation = files.every(({ operation }) => operation === "create");
    const primaryFile = files[0]!;
    const laneDocumentId = isCreation
      ? `create:${primaryFile.characterId}`
      : primaryFile.fileId;
    const creationPredecessor = isCreation
      ? undefined
      : sourceConversation
          .listEditProposals(event.payload.runId)
          .find(
            (proposal) =>
              proposal.longCharacterTarget?.files.some(
                (file) =>
                  file.fileId === primaryFile.fileId &&
                  file.operation === "create"
              ) &&
              proposal.status !== "rejected" &&
              proposal.status !== "conflict"
          );
    stageLongProposal(event, sourceConversation, {
      stageId: "long-character",
      laneDocumentId,
      documentId: laneDocumentId,
      title: isCreation
        ? t("proposalCoordinator.newCharacter", {
            characterName: primaryFile.characterName
          })
        : primaryFile.title,
      proposedText: primaryFile.afterText,
      diff: buildAgentTextDiff(
        isCreation ? "" : primaryFile.beforeText,
        primaryFile.afterText
      ),
      noChanges:
        !isCreation && primaryFile.beforeText === primaryFile.afterText,
      noChangesMessage: t(
        "proposalCoordinator.theTextHasNotChangedNoSaveIsNeeded"
      ),
      predecessorCandidateId: creationPredecessor?.id,
      extra: {
        longCharacterTarget: {
          bookId: event.payload.bookId,
          batch,
          files
        }
      }
    });
  }

  function stageLongDraftEditProposal(event: LongDraftMutationEvent): void {
    const sourceConversation = resolveAuthorizedLongStagingContext(event);
    if (!sourceConversation) return;
    const file = event.payload.file;
    stageLongProposal(event, sourceConversation, {
      stageId: "long-draft",
      laneDocumentId: file.fileId,
      documentId: file.fileId,
      title: t("proposalCoordinator.manuscript", {
        chapterTitle: file.chapterTitle
      }),
      proposedText: file.afterText,
      diff: buildAgentTextDiff(file.beforeText, file.afterText),
      noChanges: file.beforeText === file.afterText,
      noChangesMessage: t(
        "proposalCoordinator.theManuscriptHasNotChangedNoSaveIsNeeded"
      ),
      extra: {
        longDraftTarget: {
          bookId: event.payload.bookId,
          batch: event.payload.batch,
          file
        }
      }
    });
  }

  const stageLibraryEditProposal = createLibraryProposalStager(
    context,
    queueAgentEdit,
    () => proposalQueue.isDisposed(),
    drain
  );

  async function acceptDraftSectionCreationProposal(
    conversation: AgentConversationController,
    request: AgentEditReviewRequest,
    proposal: AgentEditProposal,
    automatic: boolean,
    reserved = false
  ): Promise<void> {
    if (isProposalSettledOrUnreserved(proposal, reserved)) return;
    const target = proposal.draftSectionCreationTarget;
    if (!target || target.sections.length === 0) {
      failProposal(
        conversation,
        request,
        "error",
        t(
          "proposalCoordinator.thePendingChapterCreationIsMissingRequiredParametersGenerate"
        )
      );
      return;
    }
    const currentApi = requireCatalogApi(conversation, request);
    if (!currentApi) return;
    const { directory, book } = findDraftDirectoryAndBook(proposal.workspaceId);
    if (!directory || !book) {
      failProposal(
        conversation,
        request,
        "conflict",
        t(
          "proposalCoordinator.theManuscriptDirectoryIsUnavailableChaptersCannotBeCreated"
        )
      );
      return;
    }
    const resolvedAfterSectionId = target.afterSectionId
      ? resolveProvisionalExpertSectionId(
          request.runId,
          proposal.workspaceId,
          target.afterSectionId
        )
      : undefined;

    await runWorkspaceAcceptTransaction({
      conversation,
      request,
      proposal,
      automatic,
      busyMessage: automatic
        ? t(
            "proposalCoordinator.otherContentInThisProjectIsBeingSavedAutomatic"
          )
        : t("proposalCoordinator.otherEditsToThisProjectAreBeingSavedWait"),
      acceptingMessage: automatic
        ? t(
            "proposalCoordinator.automaticallyApprovingAndCreatingBlankChapterFiles"
          )
        : t("proposalCoordinator.creatingChapterFiles"),
      fallbackErrorMessage: t(
        "proposalCoordinator.failedToCreateBlankChapters"
      ),
      onError: (conflict) => {
        const provisionalIds = target.sections.map(
          (section) => section.provisionalSectionId
        );
        if (conflict) {
          conflictDependentProvisionalFileProposals(
            conversation,
            request.runId,
            provisionalIds,
            t(
              "proposalCoordinator.theAssociatedBlankChapterCouldNotBeCreatedRelated"
            )
          );
        } else {
          pauseDependentProvisionalFileProposals(
            conversation,
            request.runId,
            provisionalIds,
            t(
              "proposalCoordinator.chapterCreationHasNotBeenConfirmedTheProseIs"
            )
          );
        }
      },
      execute: async () => {
        let lastCreatedSectionId: string | undefined;
        const createdMapping = new Map<string, string>();
        const created = await currentApi.catalog.createDraftSections({
          operationId: draftSectionCreationOperationId(proposal),
          bookId: proposal.workspaceId,
          ...(resolvedAfterSectionId
            ? { afterSectionId: resolvedAfterSectionId }
            : {}),
          force: true,
          ...(target.createWithContents
            ? {
                versionOrigin: conversationVersionOrigin(
                  conversation,
                  proposal.runId,
                  proposal.summary
                )
              }
            : {}),
          sections: target.sections.map((section) => ({
            ...(target.createWithContents && section.bodyContent
              ? { bodyContent: section.bodyContent }
              : {}),
            ...(target.createWithContents && section.characterStateContent
              ? { stateContent: section.characterStateContent }
              : {}),
            clientSectionId: section.provisionalSectionId,
            title: section.title,
            ...(section.wordCountRequirement
              ? { wordCountRequirement: section.wordCountRequirement }
              : {})
          }))
        });
        const createdCount = created.sections.length;
        for (const result of created.sections) {
          lastCreatedSectionId = result.section.id;
          createdMapping.set(result.clientSectionId, result.section.id);
          rememberProvisionalExpertSectionMapping(
            request.runId,
            proposal.workspaceId,
            result.clientSectionId,
            result.section.id
          );
        }
        if (!target.createWithContents) {
          await saveCreatedDraftSectionContents(currentApi.catalog, {
            versionOrigin: conversationVersionOrigin(
              conversation,
              proposal.runId,
              proposal.summary
            ),
            bookId: proposal.workspaceId,
            requested: target.sections,
            created: created.sections
          });
        }
        await loadCatalogSnapshot();
        const refreshedDirectory =
          catalogProjection.value?.draftDirectories.find(
            (candidate) => candidate.workspaceId === proposal.workspaceId
          );
        if (
          !createdDraftSectionsAreVisible(refreshedDirectory, created.sections)
        ) {
          throw new Error(
            t("proposalCoordinator.chaptersCreatedButTheNewChaptersCouldNotBe")
          );
        }
        remapProvisionalExpertSectionFileProposals(
          conversation,
          request.runId,
          proposal.workspaceId,
          createdMapping
        );
        if (refreshedDirectory && !automatic) {
          selectedResourceId.value = refreshedDirectory.id;
          activeCreationResourceId.value = refreshedDirectory.id;
          if (lastCreatedSectionId) {
            selectedExpertSectionIds.value = {
              ...selectedExpertSectionIds.value,
              [refreshedDirectory.id]: lastCreatedSectionId
            };
            selectedDraftFileKinds.value = {
              ...selectedDraftFileKinds.value,
              [refreshedDirectory.id]: "body"
            };
          }
        }
        conversation.updateEditProposal(request.runId, request.proposalId, {
          status: "accepted",
          proposedText: undefined,
          draftSectionCreationTarget: {
            ...target,
            sections: target.sections.map((section) => ({
              ...section,
              ...(createdMapping.get(section.provisionalSectionId)
                ? {
                    realSectionId: createdMapping.get(
                      section.provisionalSectionId
                    )!
                  }
                : {})
            }))
          },
          statusMessage: automatic
            ? t(
                "proposalCoordinator.automaticallyApprovedAndCreatedChaptersIncludingTheirSubmittedProse",
                { createdCount }
              )
            : t(
                "proposalCoordinator.createdChaptersAndSavedTheirSubmittedProseAndCharacter",
                { createdCount }
              )
        });
        if (!automatic) {
          uiMessage.success(
            t("proposalCoordinator.createdBlankChapterFiles", { createdCount })
          );
        }
      }
    });
  }

  async function acceptDraftSectionRenameProposal(
    conversation: AgentConversationController,
    request: AgentEditReviewRequest,
    proposal: AgentEditProposal,
    automatic: boolean,
    reserved = false
  ): Promise<void> {
    if (isProposalSettledOrUnreserved(proposal, reserved)) return;
    const target = proposal.draftSectionRenameTarget;
    if (!target) {
      failProposal(
        conversation,
        request,
        "error",
        t(
          "proposalCoordinator.thePendingChapterRenameIsMissingRequiredParametersGenerate"
        )
      );
      return;
    }
    const currentApi = requireCatalogApi(conversation, request);
    if (!currentApi) return;
    const { directory, book } = findDraftDirectoryAndBook(proposal.workspaceId);
    const resolveId = (id: string) =>
      resolveProvisionalExpertSectionId(
        request.runId,
        proposal.workspaceId,
        id
      );
    const sectionId = resolveId(target.sectionId);
    const position =
      target.change?.field === "afterSectionId" ? target.change : undefined;
    const unresolved = [sectionId, position?.before, position?.after].find(
      (id): id is string =>
        Boolean(id && isProvisionalExpertDraftSectionId(resolveId(id)))
    );
    if (unresolved) {
      const creation = findPendingDraftSectionCreationForProvisional(
        conversation,
        request.runId,
        unresolved
      );
      const statusMessage = creation
        ? t("proposalCoordinator.waitForDirectoryCreation")
        : t("proposalCoordinator.missingDirectoryEntry");
      conversation.updateEditProposal(request.runId, request.proposalId, {
        status: creation ? "pending" : "conflict",
        statusMessage
      });
      uiMessage.info(statusMessage);
      return;
    }
    const bodyDocument = findLiveWorkspaceDocument(
      (document) =>
        document.workspaceId === proposal.workspaceId &&
        document.stageId === "draft" &&
        document.expertSectionId === sectionId &&
        document.draftFileKind === "body" &&
        Boolean(document.catalogDocumentId)
    );
    if (!directory || !book || !bodyDocument?.catalogDocumentId) {
      failProposal(
        conversation,
        request,
        "conflict",
        t("proposalCoordinator.theTargetChapterIsUnavailableAndCannotBeRenamed")
      );
      return;
    }
    const section = directory.sections.find(
      (candidate) => candidate.id === sectionId
    );
    if (!section) {
      failProposal(
        conversation,
        request,
        "conflict",
        t("proposalCoordinator.theTargetChapterNoLongerExistsAndCannotBe")
      );
      return;
    }

    await runWorkspaceAcceptTransaction({
      conversation,
      request,
      proposal,
      automatic,
      busyMessage: automatic
        ? t(
            "proposalCoordinator.otherContentInThisProjectIsBeingSavedAutomatic2"
          )
        : t("proposalCoordinator.otherEditsToThisProjectAreBeingSavedWait"),
      acceptingMessage: target.change
        ? t("proposalCoordinator.savingSectionChange")
        : automatic
          ? t("proposalCoordinator.automaticallyApprovingAndRenamingTheChapter")
          : t("proposalCoordinator.renamingTheChapter"),
      fallbackErrorMessage: target.change
        ? t("proposalCoordinator.sectionChangeFailed")
        : t("proposalCoordinator.failedToRenameChapter"),
      execute: async () => {
        // Core reads the current file while applying the title change. The
        // renderer projection may be stale and must never be written back.
        const change = target.change;
        const resolved = position
          ? {
              ...position,
              before: position.before && resolveId(position.before),
              after: position.after && resolveId(position.after)
            }
          : change;
        const saved = resolved
          ? await currentApi.catalog.saveDocument({
              bookId: proposal.workspaceId,
              documentId: bodyDocument.catalogDocumentId!,
              content: "",
              preserveCurrentContent: true,
              draftSectionChange: resolved
            })
          : await currentApi.catalog.saveDocument(
              shortAgentDirectDocumentWrite({
                bookId: proposal.workspaceId,
                documentId: bodyDocument.catalogDocumentId!,
                title: target.title,
                content: "",
                preserveCurrentContent: true
              })
            );
        applyAcceptedAgentDocumentLocally(
          {
            id: bodyDocument.id,
            title: saved.title,
            content: saved.content
          },
          saved.projectRevision,
          undefined
        );
        const expectedDocuments = captureWorkspaceDocumentBaselines(
          documents.value,
          proposal.workspaceId
        );
        await refreshBookAfterSuccessfulDocumentSave(
          proposal.workspaceId,
          expectedDocuments,
          saved.projectRevision
        );
        if (!resolved) {
          const draft = editorDrafts.value[bodyDocument.id];
          if (draft) {
            editorDrafts.value = {
              ...editorDrafts.value,
              [bodyDocument.id]: {
                ...draft,
                title: saved.title
              }
            };
          }
          const characterStateDocument = findLiveWorkspaceDocument(
            (document) =>
              document.workspaceId === proposal.workspaceId &&
              document.stageId === "draft" &&
              document.expertSectionId === sectionId &&
              document.draftFileKind === "character-state"
          );
          const characterDraft = characterStateDocument
            ? editorDrafts.value[characterStateDocument.id]
            : undefined;
          if (characterStateDocument && characterDraft) {
            editorDrafts.value = {
              ...editorDrafts.value,
              [characterStateDocument.id]: {
                ...characterDraft,
                title: draftCharacterStateTitle(saved.title)
              }
            };
          }
        }
        conversation.updateEditProposal(request.runId, request.proposalId, {
          status: "accepted",
          proposedText: undefined,
          ...(resolved
            ? {
                draftSectionRenameTarget: {
                  ...target,
                  sectionId,
                  change: resolved
                }
              }
            : {}),
          statusMessage: resolved
            ? t("proposalCoordinator.sectionChangeSaved")
            : automatic
              ? t(
                  "proposalCoordinator.automaticallyApprovedAndRenamedChapterTo",
                  {
                    previousTitle: target.previousTitle,
                    title: target.title
                  }
                )
              : t("proposalCoordinator.renamedChapterToAndSavedItLocally", {
                  previousTitle: target.previousTitle,
                  title: target.title
                })
        });
        if (!automatic) {
          uiMessage.success(
            resolved
              ? t("proposalCoordinator.sectionChangeSaved")
              : t("proposalCoordinator.chapterRenamedTo", {
                  title: target.title
                })
          );
        }
      }
    });
  }

  function conflictDependentDeletedSectionProposals(
    conversation: AgentConversationController,
    runId: string,
    sectionId: string,
    message: string,
    exceptProposalId?: string
  ): void {
    const bodyId = catalogDraftBodyDocumentId(sectionId);
    const stateId = catalogDraftCharacterStateDocumentId(sectionId);
    conflictMatchingProposals(
      conversation,
      runId,
      message,
      true,
      (candidate) => {
        if (exceptProposalId && candidate.id === exceptProposalId) return false;
        return (
          candidate.documentId === bodyId ||
          candidate.documentId === stateId ||
          candidate.draftSectionRenameTarget?.sectionId === sectionId ||
          (candidate.draftSectionDeletionTarget?.sectionId === sectionId &&
            candidate.id !== exceptProposalId)
        );
      }
    );
  }

  async function acceptDraftSectionDeletionProposal(
    conversation: AgentConversationController,
    request: AgentEditReviewRequest,
    proposal: AgentEditProposal,
    automatic: boolean,
    reserved = false
  ): Promise<void> {
    if (isProposalSettledOrUnreserved(proposal, reserved)) return;
    const draftUnit =
      catalogBook(proposal.workspaceId)?.bookType === "script"
        ? t("workspaceResourceCoordinator.episode")
        : t("proposalCoordinator.chapter");
    const target = proposal.draftSectionDeletionTarget;
    if (!target) {
      failProposal(
        conversation,
        request,
        "error",
        t(
          "proposalCoordinator.thePendingDeletionIsMissingRequiredParametersGenerateIt",
          { draftUnit }
        )
      );
      return;
    }
    const currentApi = requireCatalogApi(conversation, request);
    if (!currentApi) return;
    const { directory, book } = findDraftDirectoryAndBook(proposal.workspaceId);
    if (!directory || !book) {
      failProposal(
        conversation,
        request,
        "conflict",
        t(
          "proposalCoordinator.theManuscriptDirectoryIsUnavailableTheCannotBeDeleted",
          { draftUnit }
        )
      );
      return;
    }
    const section = directory.sections.find(
      (candidate) => candidate.id === target.sectionId
    );
    if (!section) {
      conversation.updateEditProposal(request.runId, request.proposalId, {
        status: "accepted",
        proposedText: undefined,
        statusMessage: t(
          "proposalCoordinator.noLongerExistsNoFurtherDeletionIsNeeded",
          { draftUnit, title: target.title }
        )
      });
      conflictDependentDeletedSectionProposals(
        conversation,
        request.runId,
        target.sectionId,
        t(
          "proposalCoordinator.theTargetWasDeletedRelatedProseChangesCannotBe",
          { draftUnit }
        ),
        request.proposalId
      );
      return;
    }
    if (directory.sections.length <= 1) {
      failProposal(
        conversation,
        request,
        "conflict",
        t("proposalCoordinator.atLeastOneMustRemainInTheManuscriptNothing", {
          draftUnit
        })
      );
      return;
    }

    await runWorkspaceAcceptTransaction({
      conversation,
      request,
      proposal,
      automatic,
      busyMessage: automatic
        ? t(
            "proposalCoordinator.otherContentInThisProjectIsBeingSavedAutomatic3"
          )
        : t("proposalCoordinator.otherEditsToThisProjectAreBeingSavedWait"),
      acceptingMessage: automatic
        ? t("proposalCoordinator.automaticallyApprovingAndDeleting", {
            draftUnit
          })
        : t("proposalCoordinator.deleting", { draftUnit }),
      fallbackErrorMessage: t("proposalCoordinator.failedToDelete", {
        draftUnit
      }),
      execute: async () => {
        const removedIndex = directory.sections.findIndex(
          (candidate) => candidate.id === target.sectionId
        );
        const fallbackSections = directory.sections.filter(
          (candidate) => candidate.id !== target.sectionId
        );
        const fallbackSection =
          fallbackSections[Math.min(removedIndex, fallbackSections.length - 1)];
        const deleted = await currentApi.catalog.deleteDraftSection({
          bookId: proposal.workspaceId,
          sectionId: target.sectionId,
          force: true
        });
        if (!deleted.deleted) {
          throw new Error(
            t("proposalCoordinator.noLongerExists", {
              draftUnit,
              title: target.title
            })
          );
        }
        const nextDrafts = { ...editorDrafts.value };
        delete nextDrafts[section.bodyDocumentId];
        delete nextDrafts[section.characterStateDocumentId];
        editorDrafts.value = nextDrafts;
        for (const conversationKey of legacyDraftSectionConversationKeys(
          proposal.workspaceId,
          target.sectionId
        )) {
          removeConversation(conversationKey);
        }
        await loadCatalogSnapshot();
        if (!automatic) {
          selectedResourceId.value = directory.id;
          activeCreationResourceId.value = directory.id;
          if (fallbackSection) {
            selectedExpertSectionIds.value = {
              ...selectedExpertSectionIds.value,
              [directory.id]: fallbackSection.id
            };
          }
          selectedDraftFileKinds.value = {
            ...selectedDraftFileKinds.value,
            [directory.id]: "body"
          };
        }
        conflictDependentDeletedSectionProposals(
          conversation,
          request.runId,
          target.sectionId,
          t(
            "proposalCoordinator.theTargetWasDeletedRelatedProseChangesCannotBe",
            { draftUnit }
          ),
          request.proposalId
        );
        conversation.updateEditProposal(request.runId, request.proposalId, {
          status: "accepted",
          proposedText: undefined,
          statusMessage: automatic
            ? t(
                "proposalCoordinator.automaticallyApprovedAndDeletedAndItsManuscriptAndCharacter",
                { draftUnit, title: target.title }
              )
            : t(
                "proposalCoordinator.deletedAndItsManuscriptAndCharacterStateFiles",
                { draftUnit, title: target.title }
              )
        });
        if (!automatic) {
          uiMessage.success(
            t("proposalCoordinator.deletedAndItsCharacterStateFile", {
              draftUnit,
              title: target.title
            })
          );
        }
      }
    });
  }

  function conflictDependentLongWorldbuildingProposals(
    conversation: AgentConversationController,
    proposal: AgentEditProposal,
    message: string
  ): void {
    conflictMatchingProposals(
      conversation,
      proposal.runId,
      message,
      false,
      (candidate) =>
        candidate.predecessorProposalId === proposal.id &&
        Boolean(candidate.longWorldbuildingTarget)
    );
  }

  function conflictDependentLongCharacterProposals(
    conversation: AgentConversationController,
    proposal: AgentEditProposal,
    message: string
  ): void {
    const createdFileIds = new Set(
      proposal.longCharacterTarget?.files
        .filter(({ operation }) => operation === "create")
        .map(({ fileId }) => fileId) ?? []
    );
    if (!createdFileIds.size) return;
    conflictMatchingProposals(
      conversation,
      proposal.runId,
      message,
      false,
      (candidate) =>
        candidate.predecessorProposalId === proposal.id &&
        Boolean(
          candidate.longCharacterTarget?.files.some(({ fileId }) =>
            createdFileIds.has(fileId)
          )
        )
    );
  }

  async function acceptLongPlotDesignProposal(
    conversation: AgentConversationController,
    request: AgentEditReviewRequest,
    proposal: AgentEditProposal,
    automatic: boolean
  ): Promise<void> {
    const target = proposal.longPlotDesignTarget;
    await runLongProposalAccept(
      longAcceptDeps,
      conversation,
      request,
      proposal,
      automatic,
      {
        target,
        unavailableMessage: t(
          "proposalCoordinator.theNovelPlotDesignServiceIsUnavailable"
        ),
        busyMessage: automatic
          ? t("proposalCoordinator.otherContentInThisBookIsBeingSavedAutomatic")
          : t("proposalCoordinator.otherEditsToThisBookAreBeingSavedWait"),
        acceptingMessage: automatic
          ? t(
              "proposalCoordinator.automaticallyApprovingCheckingImpactsAndSavingPlotDesign"
            )
          : t("proposalCoordinator.checkingImpactsAndSavingPlotDesign"),
        unsavedChangesMessage: t(
          "proposalCoordinator.currentNovelEditsAreUnsavedPlotDesignWasNot"
        ),
        impactLabel: t("catalogWorkspace.plotDesign"),
        holdStatusMessage: t(
          "proposalCoordinator.structuralAndRelatedImpactsHaveBeenLoadedReviewThe"
        ),
        holdNotificationMessage: t(
          "proposalCoordinator.reviewThePlotDesignAndRelatedImpactsBeforeConfirming"
        ),
        impactChangedNotificationMessage: t(
          "proposalCoordinator.plotDesignImpactsChangedConfirmAgain"
        ),
        fallbackErrorMessage: t(
          "proposalCoordinator.failedToSavePlotDesignTheCurrentStructureIs"
        ),
        refreshFailedMessage: (message) =>
          t("proposalCoordinator.plotDesignSavedButRefreshFailed", { message }),
        awaitRefreshOnApply: true,
        successToastMessage: t(
          "proposalCoordinator.plotDesignAcceptedAndSaved"
        ),
        acceptedStatusMessage: (refreshed) =>
          refreshed
            ? t("proposalCoordinator.savedPlotDesign", {
                value: automatic
                  ? t("proposalCoordinator.automaticallyApprovedAnd")
                  : t("proposalCoordinator.acceptedAnd")
              })
            : t(
                "proposalCoordinator.plotDesignSavedButTheInterfaceRefreshFailedRefresh"
              ),
        patchTarget: (batch, expectedImpact) => ({
          longPlotDesignTarget: { ...target!, batch, expectedImpact }
        })
      }
    );
  }

  async function acceptLongCharacterFileProposal(
    conversation: AgentConversationController,
    request: AgentEditReviewRequest,
    proposal: AgentEditProposal,
    automatic: boolean
  ): Promise<void> {
    const target = proposal.longCharacterTarget;
    const isCreation = Boolean(
      target?.files.every(({ operation }) => operation === "create")
    );
    await runLongProposalAccept(
      longAcceptDeps,
      conversation,
      request,
      proposal,
      automatic,
      {
        target,
        unavailableMessage: t(
          "proposalCoordinator.theNovelCharacterFileServiceIsUnavailable"
        ),
        busyMessage: automatic
          ? t(
              "proposalCoordinator.otherContentInThisBookIsBeingSavedAutomatic2"
            )
          : t("proposalCoordinator.otherEditsToThisBookAreBeingSavedWait"),
        acceptingMessage: isCreation
          ? automatic
            ? t(
                "proposalCoordinator.automaticallyApprovingAndCreatingCharacterProfiles"
              )
            : t("proposalCoordinator.creatingCharacterProfiles")
          : automatic
            ? t(
                "proposalCoordinator.automaticallyApprovingAndSavingCharacterProfiles"
              )
            : t("proposalCoordinator.savingCharacterProfiles"),
        unsavedChangesMessage: t(
          "proposalCoordinator.currentNovelEditsAreUnsavedCharacterProfilesWereNot"
        ),
        impactLabel: t("proposalCoordinator.characterProfile"),
        holdStatusMessage: t(
          "proposalCoordinator.profileAndRelatedImpactsHaveBeenLoadedReviewThe"
        ),
        holdNotificationMessage: t(
          "proposalCoordinator.reviewTheCharacterProfileAndRelatedImpactsBeforeConfirming"
        ),
        impactChangedNotificationMessage: t(
          "proposalCoordinator.characterProfileImpactsChangedConfirmAgain"
        ),
        fallbackErrorMessage: t(
          "proposalCoordinator.failedToSaveCharacterProfilesTheOriginalFilesAre"
        ),
        refreshFailedMessage: (message) =>
          t("proposalCoordinator.characterProfilesSavedButRefreshFailed", {
            message
          }),
        awaitRefreshOnApply: true,
        successToastMessage: isCreation
          ? t("proposalCoordinator.characterProfilesCreated")
          : t("proposalCoordinator.characterProfilesAcceptedAndSaved"),
        acceptedStatusMessage: (refreshed) =>
          isCreation
            ? automatic
              ? t(
                  "proposalCoordinator.characterAndBothProfilesAutomaticallyApprovedAndCreated"
                )
              : t(
                  "proposalCoordinator.characterAndBothProfilesCreatedAndSavedToLocal"
                )
            : refreshed
              ? t("proposalCoordinator.savedToLocalMarkdown", {
                  value: automatic
                    ? t("proposalCoordinator.automaticallyApprovedAnd")
                    : t("proposalCoordinator.acceptedAnd")
                })
              : t(
                  "proposalCoordinator.savedToLocalMarkdownButTheInterfaceRefreshFailed"
                ),
        patchTarget: (batch, expectedImpact) => ({
          longCharacterTarget: { ...target!, batch, expectedImpact }
        }),
        prepareBatch: async (longApi, currentTarget) => {
          const latest = await longApi.getWorkspaceIndex({
            bookId: currentTarget.bookId
          });
          const currentFiles = new Map([
            ...(latest.workspaceIndex.characterOverview
              ? [
                  [
                    latest.workspaceIndex.characterOverview.id,
                    latest.workspaceIndex.characterOverview
                  ] as const
                ]
              : []),
            ...latest.workspaceIndex.characterFiles.flatMap((entry) => [
              [entry.coreProfile.id, entry.coreProfile] as const,
              [entry.relationships.id, entry.relationships] as const
            ])
          ]);
          if (isCreation) {
            if (
              currentTarget.files.some((file) => currentFiles.has(file.fileId))
            ) {
              return {
                kind: "conflict",
                message: t(
                  "proposalCoordinator.someProfilesForThisCharacterAlreadyExistNoDuplicate"
                )
              };
            }
          } else {
            const missing = currentTarget.files.find(
              (file) => !currentFiles.has(file.fileId)
            );
            if (missing) {
              await refreshLongProposalWorkspace(currentTarget.bookId);
              return {
                kind: "conflict",
                message: t(
                  "proposalCoordinator.theTargetCharacterProfileNoLongerExistsTheseChanges"
                )
              };
            }
          }
          const batch = currentTarget.expectedImpact
            ? LongWorkspaceOperationBatchSchema.parse(currentTarget.batch)
            : LongWorkspaceOperationBatchSchema.parse({
                ...currentTarget.batch,
                operations: (() => {
                  const nextOrderByGroup = new Map<string, number>();
                  return currentTarget.batch.operations.map((operation) => {
                    if (operation.type !== "character.create") return operation;
                    const group = operation.character.group;
                    const nextOrder =
                      (nextOrderByGroup.get(group) ??
                        latest.workspaceIndex.characters.filter(
                          (character) => character.group === group
                        ).length) + 1;
                    nextOrderByGroup.set(group, nextOrder);
                    return {
                      ...operation,
                      character: { ...operation.character, order: nextOrder }
                    };
                  });
                })()
              });
          return { kind: "ready", batch };
        }
      }
    );
  }

  async function acceptLongDraftProposal(
    conversation: AgentConversationController,
    request: AgentEditReviewRequest,
    proposal: AgentEditProposal,
    automatic: boolean
  ): Promise<void> {
    const target = proposal.longDraftTarget;
    await runLongProposalAccept(
      longAcceptDeps,
      conversation,
      request,
      proposal,
      automatic,
      {
        target,
        unavailableMessage: t(
          "proposalCoordinator.theNovelManuscriptServiceIsUnavailable"
        ),
        busyMessage: automatic
          ? t(
              "proposalCoordinator.otherContentInThisBookIsBeingSavedAutomatic3"
            )
          : t("proposalCoordinator.otherEditsToThisBookAreBeingSavedWait"),
        acceptingMessage: automatic
          ? t("proposalCoordinator.automaticallyApprovingAndSavingChapterProse")
          : t("proposalCoordinator.savingChapterProse"),
        unsavedChangesMessage: t(
          "proposalCoordinator.currentNovelEditsAreUnsavedChapterProseWasNot"
        ),
        impactLabel: t("proposalCoordinator.chapterProse"),
        holdStatusMessage: t(
          "proposalCoordinator.manuscriptAndRelatedImpactsHaveBeenLoadedReviewThe"
        ),
        holdNotificationMessage: t(
          "proposalCoordinator.reviewTheChapterProseAndRelatedImpactsBeforeConfirming"
        ),
        impactChangedNotificationMessage: t(
          "proposalCoordinator.chapterProseImpactsChangedConfirmAgain"
        ),
        fallbackErrorMessage: t(
          "proposalCoordinator.failedToSaveChapterProseTheOriginalFilesAre"
        ),
        refreshFailedMessage: (message) =>
          t("proposalCoordinator.chapterProseSavedButRefreshFailed", {
            message
          }),
        awaitRefreshOnApply: true,
        successToastMessage: t(
          "proposalCoordinator.chapterProseAcceptedAndSaved"
        ),
        acceptedStatusMessage: (refreshed) =>
          refreshed
            ? t("proposalCoordinator.savedChapterProseToLocalMarkdown", {
                value: automatic
                  ? t("proposalCoordinator.automaticallyApprovedAnd")
                  : t("proposalCoordinator.acceptedAnd")
              })
            : t(
                "proposalCoordinator.chapterProseSavedButTheInterfaceRefreshFailedRefresh"
              ),
        patchTarget: (batch, expectedImpact) => ({
          longDraftTarget: { ...target!, batch, expectedImpact }
        }),
        prepareBatch: async (longApi, currentTarget) => {
          const latest = await longApi.getWorkspaceIndex({
            bookId: currentTarget.bookId
          });
          const chapter = latest.workspaceIndex.chapters.find(
            ({ chapterCardId }) =>
              chapterCardId === currentTarget.file.chapterCardId
          );
          if (!chapter || chapter.body.id !== currentTarget.file.fileId) {
            return {
              kind: "conflict",
              message: t(
                "proposalCoordinator.theTargetChapterCardOrProseNoLongerExists"
              )
            };
          }
          return {
            kind: "ready",
            batch: LongWorkspaceOperationBatchSchema.parse(currentTarget.batch)
          };
        }
      }
    );
  }

  function waitForPrerequisiteProposals(
    conversation: AgentConversationController,
    request: AgentEditReviewRequest,
    blockers: readonly (AgentEditProposal | undefined)[]
  ): boolean {
    if (
      blockers.some(
        (candidate) =>
          !candidate ||
          candidate.status === "rejected" ||
          candidate.status === "conflict"
      )
    ) {
      conversation.updateEditProposal(request.runId, request.proposalId, {
        status: "conflict",
        proposedText: undefined,
        statusMessage: t(
          "proposalCoordinator.anEarlierAgentEditCouldNotBeSavedThis"
        )
      });
      return true;
    }
    const pending = blockers.find((candidate): candidate is AgentEditProposal =>
      Boolean(candidate && candidate.status !== "accepted")
    );
    if (!pending) return false;
    conversation.updateEditProposal(request.runId, request.proposalId, {
      status: "pending",
      statusMessage:
        pending.status === "accepting"
          ? t("proposalCoordinator.waitingForEarlierEditsToFinishSaving")
          : pending.status === "error"
            ? t("proposalCoordinator.predecessorSaveFailed", {
                title: pending.title,
                detail: pending.statusMessage ?? ""
              })
            : t("proposalCoordinator.reviewPredecessorFirst", {
                title: pending.title
              })
    });
    return true;
  }

  async function resolveProvisionalCreationDependency(options: {
    conversation: AgentConversationController;
    request: AgentEditReviewRequest;
    creation: AgentEditProposal | undefined;
    automatic: boolean;
    acceptCreation: (
      conversation: AgentConversationController,
      request: AgentEditReviewRequest,
      proposal: AgentEditProposal,
      automatic: boolean
    ) => Promise<void>;
    errorStatusMessage: string;
    acceptingStatusMessage: string;
    waitingMessage: string;
    blockedMessage: string;
  }): Promise<boolean> {
    const { conversation, request, creation } = options;
    if (creation?.status === "error" || creation?.status === "accepting") {
      conversation.updateEditProposal(request.runId, request.proposalId, {
        status: "pending",
        statusMessage:
          creation.status === "error"
            ? options.errorStatusMessage
            : options.acceptingStatusMessage
      });
      return true;
    }
    if (!creation) return false;
    await options.acceptCreation(
      conversation,
      {
        runId: request.runId,
        proposalId: creation.id,
        decision: "accept"
      },
      creation,
      options.automatic
    );
    return reconcileCreationDependencyAfterAttempt({
      conversation,
      runId: request.runId,
      proposalId: request.proposalId,
      creationProposalId: creation.id,
      waitingMessage: options.waitingMessage,
      blockedMessage: options.blockedMessage
    });
  }

  async function applyAgentEdit(...args: Parameters<typeof commitAgentEdit>) {
    const [conversation, request] = args;
    const { runId, proposalId, decision } = request;
    const proposal = conversation.getEditProposal(runId, proposalId);
    if (
      !context.manualUi ||
      !proposal ||
      decision !== "accept" ||
      proposal.manualRevisionExperienceTarget
    )
      return commitAgentEdit(...args);
    const gate = await context.manualUi.beforeProposal(proposal);
    if (!gate) {
      removeQueuedAgentEdit(conversation, runId, proposalId);
      if (
        conversation.getEditProposal(runId, proposalId)?.status === "accepting"
      )
        conversation.updateEditProposal(runId, proposalId, {
          status: "pending",
          approvalMode: "request-approval",
          statusMessage: ""
        });
      return;
    }
    await commitAgentEdit(...args);
    if (conversation.getEditProposal(runId, proposalId)?.status === "accepted")
      await gate.reset?.();
  }

  async function commitAgentEdit(
    conversation: AgentConversationController,
    request: AgentEditReviewRequest,
    automatic = false,
    reservation?: {
      decisionToken: string;
      expectedProposedRevision: string;
    }
  ): Promise<void> {
    let proposal = conversation.getEditProposal(
      request.runId,
      request.proposalId
    );
    if (!proposal) {
      uiMessage.error(
        t("proposalCoordinator.thePendingAgentChangeNoLongerExistsGenerateIt")
      );
      return;
    }
    const reserved = Boolean(
      reservation &&
      proposal.status === "accepting" &&
      proposal.decisionToken === reservation.decisionToken &&
      (proposal.proposedRevision ?? proposal.id) ===
        reservation.expectedProposedRevision
    );
    if (reservation && !reserved) {
      return;
    }
    if (conversation.isBusy.value && !canReviewAgentEditDuringRun(proposal)) {
      uiMessage.info(
        t("proposalCoordinator.waitForTheCurrentAgentTurnToFinishBefore")
      );
      return;
    }

    if (request.decision === "reject") {
      if (proposal.status === "accepting" || proposal.status === "accepted")
        return;
      removeQueuedAgentEdit(conversation, request.runId, request.proposalId);
      conversation.updateEditProposal(request.runId, request.proposalId, {
        status: "rejected",
        proposedText: undefined,
        ...resolvedStaleBase(proposal, "kept-user"),
        statusMessage: proposal.longPlotDesignTarget
          ? t("proposalCoordinator.rejectedPlotDesignIsUnchanged")
          : proposal.longDraftTarget
            ? t("proposalCoordinator.rejectedChapterProseIsUnchanged")
            : t("proposalCoordinator.rejectedTheOriginalTextIsUnchanged")
      });
      if (proposal.draftSectionCreationTarget) {
        conflictDependentProvisionalFileProposals(
          conversation,
          request.runId,
          proposal.draftSectionCreationTarget.sections.map(
            (section) => section.provisionalSectionId
          ),
          t(
            "proposalCoordinator.creationOfTheEmptyChapterWasRejectedItsManuscript"
          )
        );
      }
      if (proposal.longWorldbuildingTarget?.file.operation === "create") {
        conflictDependentLongWorldbuildingProposals(
          conversation,
          proposal,
          t(
            "proposalCoordinator.creationOfTheEmptyWorldbuildingFileWasRejectedIts"
          )
        );
      }
      if (
        proposal.longCharacterTarget?.files.every(
          ({ operation }) => operation === "create"
        )
      ) {
        conflictDependentLongCharacterProposals(
          conversation,
          proposal,
          t(
            "proposalCoordinator.characterCreationWasRejectedTheAssociatedCharacterProfileCannot"
          )
        );
      }
      if (proposal.academicMutationTarget) {
        academicProposalLane.handleAcademicProposalRejected(
          conversation,
          proposal
        );
      }
      blockLaterAgentEditGenerations(conversation, proposal);
      const blocked = blockedEditProposalIds(
        conversation.listEditProposals(request.runId)
      );
      if (blocked.size) {
        conflictMatchingProposals(
          conversation,
          request.runId,
          t("proposalCoordinator.anEarlierAgentEditCouldNotBeSavedThis"),
          false,
          (candidate) => blocked.has(candidate.id)
        );
      }
      uiMessage.info(
        proposal.longPlotDesignTarget
          ? t(
              "proposalCoordinator.plotDesignChangesRejectedTheCurrentStructureIsUnchanged"
            )
          : proposal.longDraftTarget
            ? t(
                "proposalCoordinator.chapterChangesRejectedTheManuscriptIsUnchanged"
              )
            : t(
                "proposalCoordinator.agentEditsRejectedTheOriginalTextIsUnchanged"
              )
      );
      return;
    }

    if (isProposalSettledOrUnreserved(proposal, reserved)) return;
    if (proposal.manualRevisionExperienceTarget)
      return acceptManualExperience(context, conversation, proposal);

    if (
      proposal.predecessorProposalId &&
      waitForPrerequisiteProposals(conversation, request, [
        conversation.getEditProposal(
          request.runId,
          proposal.predecessorProposalId
        )
      ])
    ) {
      return;
    }

    if (
      proposal.longPlotDesignTarget &&
      waitForPrerequisiteProposals(
        conversation,
        request,
        findSameRunLongPrerequisites(
          conversation.listEditProposals(request.runId),
          proposal.longPlotDesignTarget.batch,
          proposal.id
        )
      )
    ) {
      return;
    }

    if (proposal.wemediaMutationTarget) {
      await weMediaProposalLane.accept(conversation, proposal);
      return;
    }
    if (proposal.academicMutationTarget) {
      await academicProposalLane.acceptAcademicWorkspaceProposal(
        conversation,
        proposal
      );
      return;
    }
    if (proposal.libraryStructureTarget) {
      await acceptLibraryStructureProposal(context, conversation, proposal);
      return;
    }
    if (proposal.libraryTarget?.operation === "create") {
      await acceptLibraryCreationProposal(
        conversation,
        request,
        proposal,
        automatic
      );
      return;
    }
    if (proposal.longWorldbuildingTarget) {
      await acceptLongWorldbuildingFileProposal(
        conversation,
        request,
        proposal,
        automatic
      );
      return;
    }
    if (proposal.longCharacterTarget) {
      await acceptLongCharacterFileProposal(
        conversation,
        request,
        proposal,
        automatic
      );
      return;
    }
    if (proposal.longPlotDesignTarget) {
      await acceptLongPlotDesignProposal(
        conversation,
        request,
        proposal,
        automatic
      );
      return;
    }
    if (proposal.longDraftTarget) {
      await acceptLongDraftProposal(conversation, request, proposal, automatic);
      return;
    }
    if (proposal.characterStructureTarget) {
      await acceptCharacterStructureProposal(
        conversation,
        request,
        proposal,
        automatic,
        reserved
      );
      return;
    }
    if (proposal.plotStructureTarget) {
      await plotStructureProposalLane.accept(
        conversation,
        request,
        proposal,
        automatic,
        reserved
      );
      return;
    }
    if (proposal.draftSectionCreationTarget) {
      await acceptDraftSectionCreationProposal(
        conversation,
        request,
        proposal,
        automatic,
        reserved
      );
      return;
    }
    if (proposal.draftSectionRenameTarget) {
      await acceptDraftSectionRenameProposal(
        conversation,
        request,
        proposal,
        automatic,
        reserved
      );
      return;
    }
    if (proposal.draftSectionDeletionTarget) {
      await acceptDraftSectionDeletionProposal(
        conversation,
        request,
        proposal,
        automatic,
        reserved
      );
      return;
    }
    if (proposal.writingContextTarget) {
      await acceptWritingContextProposal(
        conversation,
        request,
        proposal,
        automatic,
        reserved
      );
      return;
    }

    if (proposal.provisionalExpertSection) {
      const parsedDocumentId = parseCatalogDraftDocumentId(proposal.documentId);
      if (!parsedDocumentId) {
        failProposal(
          conversation,
          request,
          "error",
          t(
            "proposalCoordinator.theTemporaryChapterAwaitingReviewHasAnInvalidFile"
          ),
          "warning"
        );
        return;
      }
      const provisionalSectionId = parsedDocumentId.sectionId;
      const creation = findPendingDraftSectionCreationForProvisional(
        conversation,
        request.runId,
        provisionalSectionId
      );
      if (
        await resolveProvisionalCreationDependency({
          conversation,
          request,
          creation,
          automatic,
          acceptCreation: acceptDraftSectionCreationProposal,
          errorStatusMessage: t(
            "proposalCoordinator.chapterCreationHasNotBeenConfirmedTheProseIs"
          ),
          acceptingStatusMessage: t(
            "proposalCoordinator.waitingForTheAssociatedChapterToBeCreated"
          ),
          waitingMessage: t(
            "proposalCoordinator.chapterCreationHasNotBeenConfirmedTheProseIs"
          ),
          blockedMessage: t(
            "proposalCoordinator.theAssociatedBlankChapterCouldNotBeCreatedRelated"
          )
        })
      ) {
        return;
      }
      if (!creation) {
        const realSectionId = resolveProvisionalExpertSectionId(
          request.runId,
          proposal.workspaceId,
          provisionalSectionId
        );
        if (realSectionId !== provisionalSectionId) {
          remapProvisionalExpertSectionFileProposals(
            conversation,
            request.runId,
            proposal.workspaceId,
            new Map([[provisionalSectionId, realSectionId]])
          );
        } else {
          const inFlight = conversation
            .listEditProposals(request.runId)
            .find(
              (candidate) =>
                candidate.draftSectionCreationTarget?.sections.some(
                  (section) =>
                    section.provisionalSectionId === provisionalSectionId
                ) && candidate.status === "accepting"
            );
          if (inFlight) {
            conversation.updateEditProposal(request.runId, request.proposalId, {
              status: "pending",
              statusMessage: t(
                "proposalCoordinator.waitingForTheAssociatedChapterToBeCreated"
              )
            });
            uiMessage.info(
              t("proposalCoordinator.otherEditsToThisProjectAreBeingSavedWait")
            );
            return;
          }
        }
      }
      const remapped = conversation.getEditProposal(
        request.runId,
        request.proposalId
      );
      if (!remapped) {
        uiMessage.error(
          t("proposalCoordinator.thePendingAgentChangeNoLongerExistsGenerateIt")
        );
        return;
      }
      proposal = remapped;
      if (proposal.provisionalExpertSection) {
        failProposal(
          conversation,
          request,
          "conflict",
          t("proposalCoordinator.theEmptyTargetChapterHasNotBeenSavedYet")
        );
        return;
      }
    }

    if (proposal.provisionalCharacterItemId) {
      const creation = findPendingCharacterCreationForProvisional(
        conversation,
        request.runId,
        proposal.provisionalCharacterItemId
      );
      if (
        await resolveProvisionalCreationDependency({
          conversation,
          request,
          creation,
          automatic,
          acceptCreation: acceptCharacterStructureProposal,
          errorStatusMessage: t(
            "proposalCoordinator.characterCreationHasNotBeenConfirmedTheContentHas"
          ),
          acceptingStatusMessage: t(
            "proposalCoordinator.waitingForTheAssociatedCharacterEntryToBeCreated"
          ),
          waitingMessage: t(
            "proposalCoordinator.characterCreationHasNotBeenConfirmedTheContentHas"
          ),
          blockedMessage: t(
            "proposalCoordinator.theAssociatedCharacterEntryCouldNotBeCreatedIts"
          )
        })
      ) {
        return;
      }
      const createdTarget = findLiveWorkspaceDocument(
        (document) =>
          document.workspaceId === proposal.workspaceId &&
          document.catalogDocumentId === proposal.provisionalCharacterItemId
      );
      if (!createdTarget) {
        failProposal(
          conversation,
          request,
          "conflict",
          t("proposalCoordinator.theTargetCharacterEntryHasNotBeenSavedYet")
        );
        return;
      }
    }

    const unloadedDocument = documents.value.find(
      (document) =>
        document.id === proposal.documentId &&
        document.catalogContentLoaded === false
    );
    if (unloadedDocument) {
      try {
        await loadProposalDocument(context, unloadedDocument);
      } catch (error) {
        failProposal(
          conversation,
          request,
          "error",
          formatError(
            error,
            t(
              "workspaceResourceCoordinator.failedToReadTheManuscriptSelectItAgainAnd"
            )
          )
        );
        return;
      }
    }
    const target = findLiveWorkspaceDocument(
      (document) => document.id === proposal.documentId
    );
    const persistedDocument = documents.value.find(
      (document) => document.id === proposal.documentId
    );
    if (!target || !persistedDocument || target.readOnly) {
      failProposal(
        conversation,
        request,
        "error",
        t("proposalCoordinator.theTargetManuscriptIsNoLongerAvailableThisAgent")
      );
      return;
    }

    if (proposal.libraryTarget) {
      const library = findCatalogLibrary(
        proposal.libraryTarget.domain,
        proposal.libraryTarget.libraryId
      );
      if (
        !library ||
        !currentLibraryProjectRevisionMatches(proposal, library.projectRevision)
      ) {
        failProposal(
          conversation,
          request,
          "conflict",
          t(
            "proposalCoordinator.theLibraryDirectoryChangedDuringReviewTheAgentEdit"
          )
        );
        return;
      }
    }

    if (
      acceptingAgentEditWorkspaceIds.value.has(proposal.workspaceId) ||
      documents.value.some(
        (document) =>
          (document.workspaceId === proposal.workspaceId ||
            (proposal.libraryTarget !== undefined &&
              document.domain === proposal.libraryTarget.domain &&
              document.libraryId === proposal.libraryTarget.libraryId)) &&
          savingDocumentIds.value.has(document.id)
      )
    ) {
      // Editing stays open during runs, so user saves often overlap automatic
      // ones; wait in the queue and retry once the user's saves finish.
      conversation.updateEditProposal(request.runId, request.proposalId, {
        status: "pending",
        statusMessage: automatic
          ? t("proposalCoordinator.waitingForYourSaveToFinish")
          : t("proposalCoordinator.otherEditsToThisProjectAreBeingSavedWait")
      });
      if (!automatic) {
        uiMessage.info(
          t("proposalCoordinator.otherEditsToThisProjectAreBeingSavedWait")
        );
      }
      return;
    }

    const currentDraft = editorDrafts.value[target.id];
    if (
      typeof proposal.proposedText === "string" &&
      persistedDocument.content === proposal.proposedText &&
      (!proposal.libraryTarget || persistedDocument.title === proposal.title)
    ) {
      const staleRecoveryDraft = Boolean(
        currentDraft &&
        currentDraft.title === persistedDocument.title &&
        (currentDraft.content === persistedDocument.content ||
          currentDraft.content === proposal.proposedText)
      );
      if (staleRecoveryDraft) {
        const nextDrafts = { ...editorDrafts.value };
        delete nextDrafts[target.id];
        editorDrafts.value = nextDrafts;
      }
      conversation.updateEditProposal(request.runId, request.proposalId, {
        status: "accepted",
        proposedText: undefined,
        statusMessage:
          currentDraft && !staleRecoveryDraft
            ? t(
                "proposalCoordinator.theseEditsAreAlreadyInTheLocalMarkdownFile"
              )
            : t(
                "proposalCoordinator.theseEditsAreAlreadyInTheLocalMarkdownFile2"
              )
      });
      if (!automatic) {
        uiMessage.success(
          t("proposalCoordinator.theAgentEditsAreAlreadySavedInTheLocal")
        );
      }
      return;
    }

    if (typeof proposal.proposedText !== "string") {
      failProposal(
        conversation,
        request,
        "error",
        t(
          "proposalCoordinator.thePendingChangesAreMissingTheCompleteRevisedText"
        )
      );
      return;
    }
    const liveContent =
      currentDraft?.dirty || persistedDocument.catalogContentLoaded !== false
        ? target.content
        : undefined;
    const acceptBase = resolveTextProposalAcceptBase(
      proposal,
      liveContent,
      agentWrittenRevisions.get(target.id)
    );
    if (acceptBase.kind === "stale") {
      holdStaleTextProposal(
        conversation,
        request.runId,
        proposal,
        liveContent,
        acceptBase.currentRevision
      );
      return;
    }

    const proposedText = proposal.proposedText;
    const payload = {
      id: target.id,
      title: proposal.title,
      content: proposedText
    };
    conversation.updateEditProposal(request.runId, request.proposalId, {
      status: "accepting",
      statusMessage: automatic
        ? t(
            "proposalCoordinator.automaticallyApprovingAndSavingToLocalMarkdown"
          )
        : t("proposalCoordinator.savingToLocalMarkdown"),
      // Overwriting replaces the user's version; undo must restore it.
      ...(acceptBase.overwrite && liveContent !== undefined
        ? {
            discardSnapshot: {
              ...proposal.discardSnapshot,
              beforeText: liveContent,
              beforeTitle: target.title
            }
          }
        : {})
    });
    setAgentEditDocumentAccepting(target.id, true);
    setAgentEditWorkspaceAccepting(proposal.workspaceId, true);
    const draftAtAccept = currentDraft;
    const currentApi = api();

    try {
      let persisted = false;
      if (
        persistedDocument.workspaceId &&
        persistedDocument.catalogDocumentId
      ) {
        if (!currentApi) {
          throw new Error(t("short.theDesktopFileServiceIsUnavailable"));
        }
        const saved = await currentApi.catalog.saveDocument(
          shortAgentCheckedDocumentWrite(
            {
              bookId: persistedDocument.workspaceId,
              documentId: persistedDocument.catalogDocumentId,
              content: payload.content,
              versionOrigin: conversationVersionOrigin(
                conversation,
                proposal.runId,
                proposal.summary
              )
            },
            expectedDiskRevision(
              persistedDocument.catalogContentLoaded === false
                ? undefined
                : persistedDocument.content
            )
          )
        );
        applyAcceptedAgentDocumentLocally(
          { id: payload.id, title: saved.title, content: saved.content },
          saved.projectRevision,
          draftAtAccept
        );
        const expectedDocuments = captureWorkspaceDocumentBaselines(
          documents.value,
          persistedDocument.workspaceId
        );
        await refreshBookAfterSuccessfulDocumentSave(
          persistedDocument.workspaceId,
          expectedDocuments,
          saved.projectRevision
        );
        persisted = true;
      } else if (
        proposal.libraryTarget?.operation === "edit-overview" &&
        persistedDocument.catalogLibraryField === "overview" &&
        persistedDocument.libraryId &&
        (persistedDocument.domain === "material" ||
          persistedDocument.domain === "skill")
      ) {
        if (!currentApi) {
          throw new Error(t("short.theDesktopFileServiceIsUnavailable"));
        }
        const updated = await currentApi.catalog.updateLibrary({
          ...(proposal.libraryTarget.managementScope
            ? { managementScope: proposal.libraryTarget.managementScope }
            : {}),
          domain: persistedDocument.domain,
          libraryId: persistedDocument.libraryId,
          overview: payload.content,
          ...(persistedDocument.catalogProjectRevision === undefined
            ? {}
            : {
                baseProjectRevision:
                  findCatalogLibrary(
                    persistedDocument.domain,
                    persistedDocument.libraryId
                  )?.projectRevision ?? persistedDocument.catalogProjectRevision
              })
        });
        await applyUpdatedCatalogLibrary(persistedDocument.domain, updated);
        applyAcceptedAgentDocumentLocally(
          {
            id: payload.id,
            title: persistedDocument.title,
            content: updated.overview
          },
          updated.projectRevision,
          draftAtAccept
        );
        rememberAcceptedLibraryMutation(proposal);
        persisted = true;
      } else if (
        proposal.libraryTarget?.operation === "edit" &&
        persistedDocument.catalogEntryId &&
        persistedDocument.libraryId &&
        (persistedDocument.domain === "material" ||
          persistedDocument.domain === "skill")
      ) {
        if (!currentApi) {
          throw new Error(t("short.theDesktopFileServiceIsUnavailable"));
        }
        const library = findCatalogLibrary(
          persistedDocument.domain,
          persistedDocument.libraryId
        );
        if (!library) {
          throw new Error(t("short.theTargetLibraryNoLongerExists"));
        }
        const projectRevision = library.projectRevision;
        const saved = await currentApi.catalog.saveLibraryEntry({
          ...(proposal.libraryTarget.managementScope
            ? { managementScope: proposal.libraryTarget.managementScope }
            : {}),
          domain: persistedDocument.domain,
          libraryId: persistedDocument.libraryId,
          entryId: persistedDocument.catalogEntryId,
          title: payload.title,
          content: payload.content,
          baseRevision:
            currentDraft?.baseRevision ??
            createShortWorkspaceContentRevision(persistedDocument.content),
          ...(projectRevision === undefined
            ? {}
            : { baseProjectRevision: projectRevision })
        });
        const synchronizedProjectRevision = await applySavedLibraryEntry(
          persistedDocument.domain,
          persistedDocument.libraryId,
          saved,
          projectRevision === undefined ? undefined : projectRevision + 1
        );
        applyAcceptedAgentDocumentLocally(
          { id: payload.id, title: saved.title, content: saved.body },
          synchronizedProjectRevision,
          draftAtAccept
        );
        rememberAcceptedLibraryMutation(proposal);
        persisted = true;
      } else {
        applyAcceptedAgentDocumentLocally(payload, undefined, draftAtAccept);
      }

      const newerDraftPreserved = Boolean(editorDrafts.value[payload.id]);
      agentWrittenRevisions.set(
        target.id,
        createShortWorkspaceContentRevision(proposedText)
      );
      conversation.updateEditProposal(request.runId, request.proposalId, {
        status: "accepted",
        proposedText: undefined,
        ...(acceptBase.overwrite
          ? resolvedStaleBase(proposal, "overwrote")
          : {}),
        statusMessage: newerDraftPreserved
          ? t(
              "proposalCoordinator.savedTheReviewedAgentEditsNewerChangesMadeDuring",
              {
                value: automatic
                  ? t("proposalCoordinator.automaticallyApprovedAnd")
                  : t("proposalCoordinator.successfully")
              }
            )
          : persisted
            ? t("proposalCoordinator.savedToTheLocalFile", {
                value: automatic
                  ? t("proposalCoordinator.automaticallyApprovedAnd")
                  : t("proposalCoordinator.acceptedAnd")
              })
            : t(
                "proposalCoordinator.theCurrentWorkspaceThisPreviewHasNoCorrespondingLocal",
                {
                  value: automatic
                    ? t("proposalCoordinator.automaticallyApprovedAndWrittenTo")
                    : t("proposalCoordinator.acceptedInto")
                }
              )
      });
      if (!automatic) {
        uiMessage.success(
          persisted
            ? t("proposalCoordinator.agentEditsAcceptedAndSaved")
            : t("proposalCoordinator.agentEditsAccepted")
        );
      }
    } catch (error: unknown) {
      const conflict = isCatalogConflict(error);
      const bookId = persistedDocument.catalogDocumentId
        ? persistedDocument.workspaceId
        : undefined;
      if (conflict && bookId) {
        // The text changed between the check and Core's write: reload it and
        // let the user decide, exactly as if it had been stale beforehand.
        await refreshBookAfterSuccessfulDocumentSave(
          bookId,
          captureWorkspaceDocumentBaselines(documents.value, bookId)
        ).catch(() => false);
        const latest = findLiveWorkspaceDocument(
          (document) => document.id === proposal.documentId
        );
        const latestContent =
          latest &&
          (editorDrafts.value[latest.id]?.dirty ||
            latest.catalogContentLoaded !== false)
            ? latest.content
            : undefined;
        holdStaleTextProposal(
          conversation,
          request.runId,
          proposal,
          latestContent,
          staleRevisionAfterConflict(error, latestContent, proposal)
        );
        return;
      }
      const message = conflict
        ? t(
            "proposalCoordinator.theLocalMarkdownFileWasUpdatedElsewhereTheAgent"
          )
        : formatError(
            error,
            t("proposalCoordinator.couldNotSaveTheAgentEditsTheOriginalText")
          );
      conversation.updateEditProposal(request.runId, request.proposalId, {
        status: conflict ? "conflict" : "error",
        statusMessage: message
      });
      if (conflict) {
        await loadCatalogSnapshot();
        uiMessage.warning(message);
      } else {
        uiMessage.error(message);
      }
    } finally {
      setAgentEditDocumentAccepting(target.id, false);
      setAgentEditWorkspaceAccepting(proposal.workspaceId, false);
    }
  }

  async function acceptWritingContextProposal(
    conversation: AgentConversationController,
    request: AgentEditReviewRequest,
    proposal: AgentEditProposal,
    automatic: boolean,
    reserved = false
  ): Promise<void> {
    if (isProposalSettledOrUnreserved(proposal, reserved)) return;
    const contextTarget = proposal.writingContextTarget;
    if (!contextTarget) return;
    const currentApi = api();
    if (!currentApi) {
      failProposal(
        conversation,
        request,
        "error",
        t("short.theDesktopFileServiceIsUnavailable")
      );
      return;
    }
    if (typeof proposal.proposedText !== "string") {
      failProposal(
        conversation,
        request,
        "error",
        t(
          "proposalCoordinator.thePendingChangesAreMissingTheCompleteRevisedText"
        )
      );
      return;
    }
    if (acceptingAgentEditWorkspaceIds.value.has(proposal.workspaceId)) {
      conversation.updateEditProposal(request.runId, request.proposalId, {
        status: "pending",
        statusMessage: automatic
          ? t("proposalCoordinator.waitingForYourSaveToFinish")
          : t("proposalCoordinator.otherEditsToThisProjectAreBeingSavedWait")
      });
      if (!automatic) {
        uiMessage.info(
          t("proposalCoordinator.otherEditsToThisProjectAreBeingSavedWait")
        );
      }
      return;
    }

    const writingContextId = `writing-context:${contextTarget.bookId}`;
    const proposedText = proposal.proposedText;
    setAgentEditDocumentAccepting(writingContextId, true);
    setAgentEditWorkspaceAccepting(proposal.workspaceId, true);
    try {
      const current = await currentApi.catalog.readWritingContext({
        bookId: contextTarget.bookId
      });
      if (current.truncated) {
        failProposal(
          conversation,
          request,
          "conflict",
          t("proposalCoordinator.writingContextUpdatedElsewhere")
        );
        return;
      }
      const currentRevision = createShortWorkspaceContentRevision(
        current.content
      );
      if (current.content === proposedText) {
        agentWrittenRevisions.set(
          writingContextId,
          createShortWorkspaceContentRevision(proposedText)
        );
        notifyWritingContextUpdated(contextTarget.bookId, proposedText);
        conversation.updateEditProposal(request.runId, request.proposalId, {
          status: "accepted",
          proposedText: undefined,
          statusMessage: t(
            "proposalCoordinator.theseEditsAreAlreadyInTheLocalMarkdownFile2"
          )
        });
        if (!automatic) {
          uiMessage.success(
            t("proposalCoordinator.theAgentEditsAreAlreadySavedInTheLocal")
          );
        }
        return;
      }

      const acceptBase = resolveTextProposalAcceptBase(
        proposal,
        current.content,
        agentWrittenRevisions.get(writingContextId)
      );
      if (acceptBase.kind === "stale") {
        holdStaleTextProposal(
          conversation,
          request.runId,
          proposal,
          current.content,
          acceptBase.currentRevision
        );
        return;
      }

      conversation.updateEditProposal(request.runId, request.proposalId, {
        status: "accepting",
        statusMessage: automatic
          ? t(
              "proposalCoordinator.automaticallyApprovingAndSavingToLocalMarkdown"
            )
          : t("proposalCoordinator.savingToLocalMarkdown"),
        ...(acceptBase.overwrite
          ? {
              discardSnapshot: {
                ...proposal.discardSnapshot,
                beforeText: current.content,
                beforeTitle: proposal.title
              }
            }
          : {})
      });
      await currentApi.catalog.writeWritingContext({
        bookId: contextTarget.bookId,
        content: proposedText,
        expectedRevision: currentRevision
      });
      agentWrittenRevisions.set(
        writingContextId,
        createShortWorkspaceContentRevision(proposedText)
      );
      notifyWritingContextUpdated(contextTarget.bookId, proposedText);
      conversation.updateEditProposal(request.runId, request.proposalId, {
        status: "accepted",
        proposedText: undefined,
        ...(acceptBase.overwrite
          ? resolvedStaleBase(proposal, "overwrote")
          : {}),
        statusMessage: t("proposalCoordinator.writingContextSaved", {
          value: automatic
            ? t("proposalCoordinator.automaticallyApprovedAnd")
            : t("proposalCoordinator.acceptedAnd")
        })
      });
      if (!automatic) {
        uiMessage.success(t("proposalCoordinator.agentEditsAcceptedAndSaved"));
      }
    } catch (error: unknown) {
      const conflict = isCatalogConflict(error);
      if (conflict) {
        const latest = await currentApi.catalog
          .readWritingContext({ bookId: contextTarget.bookId })
          .catch(() => undefined);
        if (latest && !latest.truncated) {
          holdStaleTextProposal(
            conversation,
            request.runId,
            proposal,
            latest.content,
            createShortWorkspaceContentRevision(latest.content)
          );
          return;
        }
      }
      const message = conflict
        ? t("proposalCoordinator.writingContextUpdatedElsewhere")
        : formatError(
            error,
            t("proposalCoordinator.couldNotSaveTheAgentEditsTheOriginalText")
          );
      conversation.updateEditProposal(request.runId, request.proposalId, {
        status: conflict ? "conflict" : "error",
        statusMessage: message
      });
      if (conflict) uiMessage.warning(message);
      else uiMessage.error(message);
    } finally {
      setAgentEditDocumentAccepting(writingContextId, false);
      setAgentEditWorkspaceAccepting(proposal.workspaceId, false);
    }
  }

  /**
   * Leaves a full-text proposal pending until the user keeps their version
   * (reject) or overwrites the revision recorded here (accept).
   */
  function holdStaleTextProposal(
    conversation: AgentConversationController,
    runId: string,
    proposal: AgentEditProposal,
    liveContent: string | undefined,
    currentRevision: string
  ): void {
    removeQueuedAgentEdit(conversation, runId, proposal.id);
    conversation.updateEditProposal(
      runId,
      proposal.id,
      staleTextProposalPatch(proposal, liveContent, currentRevision)
    );
    if (proposal.staleBase?.currentRevision !== currentRevision) {
      uiMessage.warning(
        t("proposalCoordinator.userEditedAgentTarget", {
          title: proposal.title
        })
      );
    }
  }

  /** Swaps in the user's version; false when the card can no longer edit it. */
  function applyEditedText(
    conversation: AgentConversationController,
    request: AgentEditReviewRequest
  ): boolean {
    if (request.editedText === undefined || request.decision !== "accept") {
      return true;
    }
    const proposal = conversation.getEditProposal(
      request.runId,
      request.proposalId
    );
    const patch = proposal && editedProposalPatch(proposal, request.editedText);
    if (!patch) {
      uiMessage.warning(t("proposalCoordinator.proposalNoLongerEditable"));
      return false;
    }
    conversation.updateEditProposal(request.runId, request.proposalId, patch);
    return true;
  }

  async function reviewAgentEditForConversation(
    conversation: AgentConversationController | null,
    request: AgentEditReviewRequest
  ): Promise<void> {
    if (!conversation || !applyEditedText(conversation, request)) return;
    const proposal = conversation.getEditProposal(
      request.runId,
      request.proposalId
    );
    if (
      request.decision === "accept" &&
      proposal &&
      canReviewAgentEditDuringRun(proposal)
    ) {
      queueAgentEdit(
        conversation,
        conversation.sessionId.value,
        request.runId,
        request.proposalId,
        false,
        true
      );
      return;
    }
    await applyAgentEdit(conversation, request);
  }

  function reviewAgentEdit(request: AgentEditReviewRequest): Promise<void> {
    return reviewAgentEditForConversation(activeConversation.value, request);
  }

  function reviewLongAgentEdit(request: AgentEditReviewRequest): Promise<void> {
    return reviewAgentEditForConversation(
      activeLongConversation.value,
      request
    );
  }

  return {
    resumeRecoveredAutomaticAgentEdits: (
      ...args: Parameters<typeof resumeRecoveredAutomaticAgentEdits>
    ) => {
      if (!proposalQueue.isDisposed()) {
        resumeRecoveredAutomaticAgentEdits(...args);
      }
    },
    hasQueuedAgentEdits,
    reviewAgentEdit: (...args: Parameters<typeof reviewAgentEdit>) =>
      invokeWhileActive(() => reviewAgentEdit(...args)),
    reviewLongAgentEdit: (...args: Parameters<typeof reviewLongAgentEdit>) =>
      invokeWhileActive(() => reviewLongAgentEdit(...args)),
    discardAgentEdit: (
      ...args: Parameters<typeof acceptedEditDiscard.discardAgentEdit>
    ) => invokeWhileActive(() => acceptedEditDiscard.discardAgentEdit(...args)),
    scheduleQueuedAgentEdits: (
      ...args: Parameters<typeof scheduleQueuedAgentEdits>
    ) => {
      if (!proposalQueue.isDisposed()) scheduleQueuedAgentEdits(...args);
    },
    stageManualExperienceProposal: (
      event: import("@deepwrite/contracts/renderer").ManualRevisionExperienceProposalEventEnvelope
    ) => {
      if (proposalQueue.isDisposed()) return;
      const staged = stageManualExperience(context, event);
      if (staged?.proposal.approvalMode === "auto-approve")
        queueAgentEdit(
          staged.conversation,
          event.payload.sessionId,
          event.payload.runId,
          staged.proposal.id,
          true,
          true
        );
    },
    stageAgentEditProposal: (
      ...args: Parameters<typeof stageAgentEditProposal>
    ) => invokeWhileActive(() => stageAgentEditProposal(...args)),
    stageWeMediaWorkspaceProposal: (
      event: import("@deepwrite/contracts").WeMediaWorkspaceMutationEventEnvelope
    ) => {
      if (!proposalQueue.isDisposed()) weMediaProposalLane.stage(event);
    },
    stageAcademicWorkspaceProposal: (
      event: import("@deepwrite/contracts").AcademicWorkspaceMutationEventEnvelope
    ) => {
      if (!proposalQueue.isDisposed()) {
        academicProposalLane.stageAcademicWorkspaceProposal(event);
      }
    },
    stageLibraryStructureProposal: (
      event: import("@deepwrite/contracts").LibraryStructureProposalEventEnvelope
    ) => {
      if (proposalQueue.isDisposed()) return;
      const staged = stageLibraryStructure(context, event);
      if (staged?.proposal.approvalMode === "auto-approve")
        queueAgentEdit(
          staged.conversation,
          event.payload.sessionId,
          event.payload.runId,
          staged.proposal.id,
          true,
          savesLibraryStructureNow(staged.conversation, staged.proposal)
        );
    },
    stageLibraryEditProposal: (
      ...args: Parameters<typeof stageLibraryEditProposal>
    ) => {
      if (!proposalQueue.isDisposed()) return stageLibraryEditProposal(...args);
      return undefined;
    },
    stageLongCharacterEditProposal: (
      ...args: Parameters<typeof stageLongCharacterEditProposal>
    ) => {
      if (!proposalQueue.isDisposed()) {
        stageLongCharacterEditProposal(...args);
      }
    },
    stageLongDraftEditProposal: (
      ...args: Parameters<typeof stageLongDraftEditProposal>
    ) => {
      if (!proposalQueue.isDisposed()) stageLongDraftEditProposal(...args);
    },
    stageLongPlotDesignEditProposal: (
      ...args: Parameters<typeof stageLongPlotDesignEditProposal>
    ) => {
      if (!proposalQueue.isDisposed()) {
        stageLongPlotDesignEditProposal(...args);
      }
    },
    stageLongWorldbuildingEditProposal: (
      ...args: Parameters<typeof stageLongWorldbuildingEditProposal>
    ) => {
      if (!proposalQueue.isDisposed()) {
        stageLongWorldbuildingEditProposal(...args);
      }
    },
    drain,
    dispose
  };
}

export type ProposalCoordinator = ReturnType<typeof useProposalCoordinator>;
