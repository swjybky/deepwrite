import { wm } from "../i18n/weMedia";
import { formatError } from "../i18n/errors";
import { createScopedTranslator } from "../i18n";
import { hasBusyBookConversation } from "../utils/bookConversationKey";
import type {
  Book,
  CharacterStructureMutation,
  DeepWriteApi,
  PlotStructureMutation
} from "@deepwrite/contracts";
import { computed, nextTick, ref, type Ref, type ShallowRef } from "vue";
import type {
  CatalogWorkspaceProjection,
  DraftDirectoryProjection
} from "../data/catalogWorkspace";
import type {
  CreationTreeReorderPayload,
  DraftFileKind,
  EditorDraftState,
  ResourceTreeNode,
  ResourceTreeSection,
  WorkspaceDocument
} from "../types/workspace";
import { agentRunScopeForDocument } from "../utils/agentRunPreferences";
import { copyBookAgentTeamBinding } from "./useBookAgentTeamBinding";
import { suggestedDraftSectionTitle } from "../utils/draftFileTitles";
import {
  openCreateAcademicSectionDialog,
  openDeleteAcademicSectionDialog
} from "../stores/academicWorkspaceDialog";

const t = createScopedTranslator("workspace");

export interface ShortStructureMutationCompletion {
  succeed(): void;
  fail(): void;
}

export interface CharacterItemDialogState {
  mode: "create" | "rename" | "delete";
  bookId: string;
  itemId?: string;
  title: string;
}

export interface PendingExpertSectionDeletion {
  workspaceId: string;
  draftDirectoryId: string;
  sectionId: string;
  sectionTitle: string;
  hasContent: boolean;
  workspaceType: "short" | "script";
}

export interface PendingExpertSectionCreation {
  draftDirectoryId: string;
  workspaceType: "short" | "script";
  suggestedTitle: string;
}

interface ShortWorkspaceConversationHandle {
  isBusy: Readonly<Ref<boolean>>;
}

export interface ShortWorkspaceStructureNotifications {
  error(message: string): void;
  info(message: string): void;
  success(message: string): void;
  warning(message: string): void;
}

export interface ShortWorkspaceStructureState {
  documents: ShallowRef<WorkspaceDocument[]>;
  drafts: ShallowRef<Record<string, EditorDraftState>>;
  mutationPending: Ref<boolean>;
  selectedResourceId: Ref<string>;
  activeCreationResourceId: Ref<string>;
  selectedExpertSectionIds: Ref<Record<string, string>>;
  selectedDraftFileKinds: Ref<Record<string, DraftFileKind>>;
  savingDocumentIds: Readonly<Ref<ReadonlySet<string>>>;
  acceptingDocumentIds: Readonly<Ref<ReadonlySet<string>>>;
  acceptingWorkspaceIds: Readonly<Ref<ReadonlySet<string>>>;
}

export interface ShortWorkspaceStructureCatalogPort {
  projection: Readonly<Ref<CatalogWorkspaceProjection | null>>;
  findBook(bookId: string): Book | undefined;
  refresh(): Promise<boolean>;
  isConflict(error: unknown): boolean;
}

export interface ShortWorkspaceStructureSavePort {
  conflict: Readonly<Ref<{ documentId: string } | null>>;
  drain(): Promise<void>;
  cancel(documentId: string): void;
  persist(
    payload: { id: string; title: string; content: string },
    announceSuccess: boolean
  ): Promise<boolean>;
}

export interface ShortWorkspaceStructureResourcePort {
  sections: Readonly<Ref<readonly ResourceTreeSection[]>>;
  activeDocument: Readonly<Ref<WorkspaceDocument>>;
  activeCharacterItemTabs: Readonly<
    Ref<readonly { id: string; title: string }[]>
  >;
  activeExpertSectionId: Readonly<Ref<string | undefined>>;
  documentForResourceId(resourceId: string): WorkspaceDocument | undefined;
  resourceIdForDocumentId(documentId: string): string | undefined;
  resourceNode(resourceId: string): ResourceTreeNode | undefined;
  draftDirectoryForResourceId(
    resourceId: string
  ): DraftDirectoryProjection | undefined;
  draftFileDocument(
    directory: DraftDirectoryProjection,
    sectionId: string,
    fileKind: DraftFileKind
  ): WorkspaceDocument | undefined;
  ensureDocumentLoaded(document: WorkspaceDocument): Promise<WorkspaceDocument>;
  liveDocument(document: WorkspaceDocument): WorkspaceDocument;
  selectResource(node: ResourceTreeNode): Promise<unknown>;
  revealCatalogBook(projectId: string): Promise<void>;
}

export interface ShortWorkspaceStructureConversationPort {
  forKey(key: string, scope: string): ShortWorkspaceConversationHandle;
  entries(): Iterable<readonly [string, ShortWorkspaceConversationHandle]>;
  hasWriteBarrier(scope: string): boolean;
  remove(key: string, options?: { clearPersistence?: boolean }): void;
}

export interface ShortWorkspaceStructureCoordinatorOptions {
  api(): DeepWriteApi["catalog"] | undefined;
  state: ShortWorkspaceStructureState;
  catalog: ShortWorkspaceStructureCatalogPort;
  saves: ShortWorkspaceStructureSavePort;
  resources: ShortWorkspaceStructureResourcePort;
  conversations: ShortWorkspaceStructureConversationPort;
  refreshWorkspaceDirectory(): Promise<void>;
  notifications: ShortWorkspaceStructureNotifications;
}

interface WorkspaceMutationContext {
  bookId: string;
  epoch: number;
}

/**
 * Owns short/script structure transactions and their modal state. Mutations are
 * serialized per book so every command can re-read the authoritative project
 * revision after earlier saves or structure changes have settled.
 */
export function useShortWorkspaceStructureCoordinator(
  options: ShortWorkspaceStructureCoordinatorOptions
) {
  const { catalog, conversations, notifications, resources, saves, state } =
    options;
  const plotStructureBookId = ref<string | null>(null);
  const characterItemDialog = ref<CharacterItemDialogState | null>(null);
  const pendingExpertSectionDeletion = ref<PendingExpertSectionDeletion | null>(
    null
  );
  const pendingExpertSectionCreation = ref<PendingExpertSectionCreation | null>(
    null
  );
  const plotStructureBook = computed(() =>
    plotStructureBookId.value
      ? (catalog.findBook(plotStructureBookId.value) ?? null)
      : null
  );

  const workspaceMutationTails = new Map<string, Promise<void>>();
  const workspaceMutationEpochs = new Map<string, number>();
  let ownedPendingCount = 0;
  let characterSelectionEpoch = 0;
  let plotDialogRequestEpoch = 0;
  let disposed = false;
  let disposePromise: Promise<void> | null = null;

  function legacyDraftSectionConversationKeys(
    workspaceId: string,
    sectionId: string
  ): string[] {
    const suffix = encodeURIComponent(sectionId);
    return [
      `${workspaceId}:expert_draft_coordinator:${suffix}`,
      `${workspaceId}:expert_section_writer:${suffix}`
    ];
  }

  function workspaceEpoch(bookId: string): number {
    const epoch = (workspaceMutationEpochs.get(bookId) ?? 0) + 1;
    workspaceMutationEpochs.set(bookId, epoch);
    return epoch;
  }

  function canPublish(context: WorkspaceMutationContext): boolean {
    return (
      !disposed && workspaceMutationEpochs.get(context.bookId) === context.epoch
    );
  }

  function enqueueWorkspaceMutation(
    bookId: string,
    task: (context: WorkspaceMutationContext) => Promise<void>
  ): Promise<void> | null {
    if (disposed) return null;
    // A foreign catalog transaction owns the shared flag. Calls already queued
    // by this coordinator may still join their per-workspace tail.
    if (state.mutationPending.value && ownedPendingCount === 0) return null;

    const context: WorkspaceMutationContext = {
      bookId,
      epoch: workspaceEpoch(bookId)
    };
    const predecessor = workspaceMutationTails.get(bookId) ?? Promise.resolve();
    ownedPendingCount += 1;
    state.mutationPending.value = true;

    const operation = predecessor
      .catch(() => undefined)
      .then(async () => {
        if (disposed) return;
        await task(context);
      });
    const tail = operation.then(
      () => undefined,
      () => undefined
    );
    workspaceMutationTails.set(bookId, tail);
    void tail.finally(() => {
      if (workspaceMutationTails.get(bookId) === tail) {
        workspaceMutationTails.delete(bookId);
      }
      ownedPendingCount = Math.max(0, ownedPendingCount - 1);
      if (ownedPendingCount === 0) state.mutationPending.value = false;
    });
    return operation;
  }

  async function drain(): Promise<void> {
    while (workspaceMutationTails.size > 0) {
      await Promise.allSettled([...workspaceMutationTails.values()]);
    }
  }

  function expertDraftMutationBlocked(source: WorkspaceDocument): boolean {
    return (
      state.savingDocumentIds.value.has(source.id) ||
      state.acceptingDocumentIds.value.has(source.id) ||
      Boolean(
        source.workspaceId &&
        (state.acceptingWorkspaceIds.value.has(source.workspaceId) ||
          hasBusyBookConversation(conversations.entries(), source.workspaceId))
      )
    );
  }

  async function prepareBookStructureMutation(
    bookId: string
  ): Promise<boolean> {
    await saves.drain();
    if (disposed) return false;
    const scopedDocuments = state.documents.value.filter(
      (document) => document.workspaceId === bookId
    );
    const scope = scopedDocuments[0]
      ? agentRunScopeForDocument(scopedDocuments[0])
      : `book:${bookId}`;

    for (const agentId of [
      "character_design",
      "plot_design",
      "expert_draft_coordinator"
    ] as const) {
      conversations.forKey(`${bookId}:${agentId}`, scope);
    }
    for (const sectionId of new Set(
      scopedDocuments.flatMap((document) =>
        document.expertSectionId ? [document.expertSectionId] : []
      )
    )) {
      for (const key of legacyDraftSectionConversationKeys(bookId, sectionId)) {
        conversations.forKey(key, scope);
      }
    }

    if (
      conversations.hasWriteBarrier(scope) ||
      state.acceptingWorkspaceIds.value.has(bookId)
    ) {
      notifications.warning(
        t(
          "shortWorkspaceStructureCoordinator.waitForTheCurrentAgentToFinishThenAccept"
        )
      );
      return false;
    }
    if (
      saves.conflict.value &&
      scopedDocuments.some(({ id }) => id === saves.conflict.value?.documentId)
    ) {
      notifications.warning(
        t(
          "shortWorkspaceStructureCoordinator.resolveThisProjectSOutstandingSaveConflictsFirst"
        )
      );
      return false;
    }

    for (const document of scopedDocuments) {
      if (document.readOnly) continue;
      const draft = state.drafts.value[document.id];
      if (!draft?.dirty) continue;
      saves.cancel(document.id);
      const saved = await saves.persist(
        { id: document.id, title: draft.title, content: draft.content },
        false
      );
      if (disposed) return false;
      if (!saved) {
        notifications.warning(
          t(
            "shortWorkspaceStructureCoordinator.someDraftsCouldNotBeSavedSafelyTheStructure"
          )
        );
        return false;
      }
    }
    return true;
  }

  async function duplicateCatalogBook(book: ResourceTreeNode): Promise<void> {
    const api = options.api();
    if (!api || book.unavailable) return;
    const operation = enqueueWorkspaceMutation(book.id, async (context) => {
      if (!(await prepareBookStructureMutation(book.id)) || disposed) return;
      try {
        const duplicated = await api.duplicateProject({
          domain: "book",
          projectId: book.id
        });
        if (!duplicated) return;
        await copyBookAgentTeamBinding(
          book.id,
          duplicated.projectId,
          book.workspaceType ?? "short"
        );
        await options.refreshWorkspaceDirectory();
        await catalog.refresh();
        if (canPublish(context)) {
          await nextTick();
          if (!canPublish(context)) return;
          await resources.revealCatalogBook(duplicated.projectId);
          if (canPublish(context)) {
            notifications.success(
              t("catalogLibraryTransactionsCoordinator.copiedAs", {
                label: book.label,
                title: duplicated.title
              })
            );
          }
        }
      } catch (error: unknown) {
        if (canPublish(context)) {
          notifications.error(
            formatError(
              error,
              t(
                "shortWorkspaceStructureCoordinator.couldNotDuplicateTheWritingWorkspace"
              )
            )
          );
        }
      }
    });
    if (!operation)
      notifications.info(
        t(
          "shortWorkspaceStructureCoordinator.theCurrentProjectIsBeingUpdatedPleaseWait"
        )
      );
    await operation;
  }

  async function openPlotStructureDialog(bookId: string): Promise<boolean> {
    const api = options.api();
    if (!api) return false;
    const dialogRequestEpoch = ++plotDialogRequestEpoch;
    let opened = false;
    const operation = enqueueWorkspaceMutation(bookId, async (context) => {
      if (!(await prepareBookStructureMutation(bookId))) return;
      const authoritativeBook = catalog.findBook(bookId);
      if (
        !authoritativeBook ||
        authoritativeBook.bookType === "academic" ||
        authoritativeBook.projectRevision === undefined
      ) {
        if (canPublish(context)) {
          notifications.error(
            t(
              "shortWorkspaceStructureCoordinator.theCurrentProjectHasNoVersionIdentifierItsStructure"
            )
          );
        }
        return;
      }
      if (
        !canPublish(context) ||
        dialogRequestEpoch !== plotDialogRequestEpoch
      ) {
        return;
      }
      plotStructureBookId.value = bookId;
      opened = true;
    });
    if (!operation) {
      notifications.info(
        t(
          "shortWorkspaceStructureCoordinator.theCurrentProjectIsBeingUpdatedPleaseWait"
        )
      );
      return false;
    }
    await operation;
    return opened;
  }

  function closePlotStructureDialog(): void {
    plotDialogRequestEpoch += 1;
    plotStructureBookId.value = null;
  }

  async function mutateCharacterStructure(
    mutation: CharacterStructureMutation,
    completion: ShortStructureMutationCompletion,
    bookIdOverride?: string
  ): Promise<void> {
    const api = options.api();
    const bookId = bookIdOverride ?? plotStructureBookId.value;
    if (!api || !bookId) {
      completion.fail();
      return;
    }
    const operation = enqueueWorkspaceMutation(bookId, async (context) => {
      if (!(await prepareBookStructureMutation(bookId))) {
        if (canPublish(context)) completion.fail();
        return;
      }
      const authoritativeBook = catalog.findBook(bookId);
      if (
        !authoritativeBook ||
        authoritativeBook.bookType === "wemedia" ||
        authoritativeBook.bookType === "academic" ||
        authoritativeBook.projectRevision === undefined
      ) {
        if (canPublish(context)) {
          completion.fail();
          notifications.error(
            t(
              "shortWorkspaceStructureCoordinator.theCurrentProjectHasNoVersionIdentifierItsCharacter"
            )
          );
        }
        return;
      }
      if (disposed) return;
      try {
        await api.mutateCharacterStructure({
          bookId,
          baseProjectRevision: authoritativeBook.projectRevision,
          mutation
        });
        await catalog.refresh();
        if (!canPublish(context)) return;
        completion.succeed();
        notifications.success(
          mutation.type === "setFormat"
            ? mutation.format === "list"
              ? t(
                  "shortWorkspaceStructureCoordinator.characterStructureConvertedToEntries"
                )
              : t(
                  "shortWorkspaceStructureCoordinator.characterStructureConvertedToText"
                )
            : mutation.type === "createItem"
              ? t("shortWorkspaceStructureCoordinator.characterEntryCreated")
              : mutation.type === "updateItem"
                ? t(
                    "shortWorkspaceStructureCoordinator.characterEntryNameUpdated"
                  )
                : mutation.type === "moveItem" ||
                    mutation.type === "reorderItem"
                  ? t(
                      "shortWorkspaceStructureCoordinator.characterEntriesReordered"
                    )
                  : t(
                      "shortWorkspaceStructureCoordinator.characterEntryDeleted"
                    )
        );
      } catch (error: unknown) {
        if (catalog.isConflict(error)) await catalog.refresh();
        if (!canPublish(context)) return;
        completion.fail();
        if (catalog.isConflict(error)) {
          notifications.warning(
            t(
              "shortWorkspaceStructureCoordinator.theProjectWasUpdatedElsewhereAndHasBeenReloaded"
            )
          );
        } else {
          notifications.error(
            formatError(
              error,
              t(
                "shortWorkspaceStructureCoordinator.couldNotChangeTheCharacterStructure"
              )
            )
          );
        }
      }
    });
    if (!operation) completion.fail();
    await operation;
  }

  function characterBookIdForNode(node: ResourceTreeNode): string | undefined {
    return resources.documentForResourceId(node.id)?.workspaceId;
  }

  function requestCreateCharacterItem(node: ResourceTreeNode): void {
    const bookId = characterBookIdForNode(node);
    if (!bookId) {
      notifications.warning(
        t(
          "shortWorkspaceStructureCoordinator.couldNotIdentifyTheProjectContainingThisCharacterEntry"
        )
      );
      return;
    }
    if (state.mutationPending.value || disposed) {
      notifications.info(
        t(
          "shortWorkspaceStructureCoordinator.theCurrentProjectIsBeingUpdatedPleaseWait"
        )
      );
      return;
    }
    characterItemDialog.value = { mode: "create", bookId, title: "" };
  }

  function findCharacterDirectoryNode(
    resourceId: string
  ): ResourceTreeNode | undefined {
    const visit = (
      nodes: readonly ResourceTreeNode[],
      parent?: ResourceTreeNode
    ): ResourceTreeNode | undefined => {
      for (const node of nodes) {
        if (node.id === resourceId) {
          if (node.characterDirectory) return node;
          if (parent?.characterDirectory) return parent;
          return undefined;
        }
        const nested = visit(node.children ?? [], node);
        if (nested) return nested;
      }
      return undefined;
    };
    return visit(resources.sections.value.flatMap((section) => section.nodes));
  }

  async function selectCharacterItemTab(documentId: string): Promise<void> {
    if (
      !resources.activeCharacterItemTabs.value.some(
        (tab) => tab.id === documentId
      )
    ) {
      notifications.warning(
        t(
          "shortWorkspaceStructureCoordinator.thisCharacterEntryNoLongerExistsTheListHas"
        )
      );
      return;
    }
    const requestEpoch = ++characterSelectionEpoch;
    const selectionAnchor = state.selectedResourceId.value;
    const document = state.documents.value.find(({ id }) => id === documentId);
    if (document) {
      const loaded = await resources.ensureDocumentLoaded(document);
      if (loaded.catalogContentLoaded === false) return;
    }
    if (
      disposed ||
      requestEpoch !== characterSelectionEpoch ||
      state.selectedResourceId.value !== selectionAnchor
    ) {
      return;
    }
    const resourceId =
      resources.resourceIdForDocumentId(documentId) ?? documentId;
    state.selectedResourceId.value = resourceId;
    state.activeCreationResourceId.value = resourceId;
  }

  function addCharacterItemFromEditor(): void {
    const activeDocument = resources.activeDocument.value;
    const directory =
      findCharacterDirectoryNode(state.selectedResourceId.value) ??
      (activeDocument.workspaceId
        ? findCharacterDirectoryNode(
            resources.resourceIdForDocumentId(activeDocument.id) ??
              activeDocument.id
          )
        : undefined);
    if (!directory) {
      notifications.warning(
        t(
          "shortWorkspaceStructureCoordinator.theCharacterDirectoryCouldNotBeIdentifiedACharacter"
        )
      );
      return;
    }
    requestCreateCharacterItem(directory);
  }

  function deleteCharacterItemFromEditor(): void {
    const document = resources.activeDocument.value;
    if (
      document.characterFileKind !== "item" ||
      !document.characterItemId ||
      !document.workspaceId
    ) {
      notifications.warning(
        t("shortWorkspaceStructureCoordinator.selectACharacterEntryFirst")
      );
      return;
    }
    if (state.mutationPending.value || disposed) {
      notifications.info(
        t(
          "shortWorkspaceStructureCoordinator.theCurrentProjectIsBeingUpdatedPleaseWait"
        )
      );
      return;
    }
    characterItemDialog.value = {
      mode: "delete",
      bookId: document.workspaceId,
      itemId: document.characterItemId,
      title: document.title
    };
  }

  function handleCharacterItemAction(
    action: "rename" | "move-up" | "move-down" | "delete",
    node: ResourceTreeNode
  ): void {
    const bookId = characterBookIdForNode(node);
    const itemId = node.characterItemId;
    if (!bookId || !itemId) {
      notifications.warning(
        t(
          "shortWorkspaceStructureCoordinator.couldNotIdentifyTheCharacterEntry"
        )
      );
      return;
    }
    if (action === "move-up" || action === "move-down") {
      void mutateCharacterStructure(
        {
          type: "moveItem",
          itemId,
          direction: action === "move-up" ? "up" : "down"
        },
        { succeed: () => undefined, fail: () => undefined },
        bookId
      );
      return;
    }
    if (state.mutationPending.value || disposed) {
      notifications.info(
        t(
          "shortWorkspaceStructureCoordinator.theCurrentProjectIsBeingUpdatedPleaseWait"
        )
      );
      return;
    }
    characterItemDialog.value = {
      mode: action,
      bookId,
      itemId,
      title: node.label
    };
  }

  function closeCharacterItemDialog(): void {
    if (ownedPendingCount === 0) characterItemDialog.value = null;
  }

  function submitCharacterItemDialog(title: string): void {
    const target = characterItemDialog.value;
    if (!target) return;
    const mutation: CharacterStructureMutation =
      target.mode === "create"
        ? { type: "createItem", title }
        : target.mode === "rename"
          ? { type: "updateItem", itemId: target.itemId!, title }
          : { type: "deleteItem", itemId: target.itemId! };
    void mutateCharacterStructure(
      mutation,
      {
        succeed: () => {
          if (characterItemDialog.value === target) {
            characterItemDialog.value = null;
          }
        },
        fail: () => undefined
      },
      target.bookId
    );
  }

  async function mutateWeMediaStages(
    mutation: import("@deepwrite/contracts").WeMediaStageMutation,
    completion: ShortStructureMutationCompletion
  ) {
    const api = options.api(),
      bookId = plotStructureBookId.value;
    if (!api || !bookId) return completion.fail();
    const operation = enqueueWorkspaceMutation(bookId, async (context) => {
      try {
        if (
          !(await prepareBookStructureMutation(bookId)) ||
          !canPublish(context)
        )
          return completion.fail();
        const book = catalog.findBook(bookId);
        if (book?.bookType !== "wemedia" || book.projectRevision === undefined)
          return completion.fail();
        await api.mutateWeMediaStages({
          bookId,
          baseProjectRevision: book.projectRevision,
          mutation
        });
        await catalog.refresh();
        if (canPublish(context)) completion.succeed();
      } catch (error) {
        if (catalog.isConflict(error)) await catalog.refresh();
        if (canPublish(context)) {
          completion.fail();
          notifications.error(formatError(error, wm("failed")));
        }
      }
    });
    if (!operation) return completion.fail();
    await operation;
  }
  async function mutatePlotStructure(
    mutation: PlotStructureMutation,
    completion: ShortStructureMutationCompletion,
    bookIdOverride?: string
  ): Promise<void> {
    const api = options.api();
    const bookId = bookIdOverride ?? plotStructureBookId.value;
    if (!api || !bookId) {
      completion.fail();
      return;
    }
    const operation = enqueueWorkspaceMutation(bookId, async (context) => {
      if (!(await prepareBookStructureMutation(bookId))) {
        if (canPublish(context)) completion.fail();
        return;
      }
      const authoritativeBook = catalog.findBook(bookId);
      if (
        !authoritativeBook ||
        authoritativeBook.bookType === "wemedia" ||
        authoritativeBook.bookType === "academic" ||
        authoritativeBook.projectRevision === undefined
      ) {
        if (canPublish(context)) {
          completion.fail();
          notifications.error(
            t(
              "shortWorkspaceStructureCoordinator.theCurrentProjectHasNoVersionIdentifierItsPlot"
            )
          );
        }
        return;
      }
      const deletedIndex =
        mutation.type === "delete"
          ? authoritativeBook.plotStages.findIndex(
              ({ id }) => id === mutation.stageId
            )
          : -1;
      const selectionAnchor = state.selectedResourceId.value;
      const selectedPlotStageId = state.documents.value.find(
        ({ id }) => id === selectionAnchor
      )?.stageId;
      if (disposed) return;
      try {
        await api.mutatePlotStructure({
          bookId,
          baseProjectRevision: authoritativeBook.projectRevision,
          mutation
        });
        await catalog.refresh();
        if (
          canPublish(context) &&
          state.selectedResourceId.value === selectionAnchor &&
          mutation.type === "delete" &&
          selectedPlotStageId === mutation.stageId
        ) {
          const refreshed = catalog.findBook(bookId);
          const fallbackStage =
            refreshed &&
            refreshed.bookType !== "wemedia" &&
            refreshed.bookType !== "academic"
              ? refreshed.plotStages[
                  Math.min(
                    Math.max(0, deletedIndex),
                    refreshed.plotStages.length - 1
                  )
                ]
              : undefined;
          const fallbackDocument = fallbackStage
            ? state.documents.value.find(
                (document) =>
                  document.workspaceId === bookId &&
                  document.stageId === fallbackStage.id &&
                  document.draftFileKind === undefined
              )
            : undefined;
          if (fallbackDocument) {
            state.selectedResourceId.value = fallbackDocument.id;
            state.activeCreationResourceId.value = fallbackDocument.id;
          }
        }
        if (!canPublish(context)) return;
        completion.succeed();
        notifications.success(
          mutation.type === "create"
            ? t(
                "shortWorkspaceStructureCoordinator.plotStructureCreatedAndSyncedToAllShortStories"
              )
            : mutation.type === "update"
              ? t(
                  "shortWorkspaceStructureCoordinator.plotStructureUpdatedAcrossAllProjects"
                )
              : mutation.type === "move" || mutation.type === "reorder"
                ? t(
                    "shortWorkspaceStructureCoordinator.plotStructuresReordered"
                  )
                : mutation.type === "setEnabled"
                  ? mutation.enabled
                    ? t(
                        "shortWorkspaceStructureCoordinator.plotStructureEnabled"
                      )
                    : t(
                        "shortWorkspaceStructureCoordinator.plotStructureDisabled"
                      )
                  : t(
                      "shortWorkspaceStructureCoordinator.plotStructureDeletedFromAllProjects"
                    )
        );
      } catch (error: unknown) {
        if (catalog.isConflict(error)) await catalog.refresh();
        if (!canPublish(context)) return;
        completion.fail();
        if (catalog.isConflict(error)) {
          notifications.warning(
            t(
              "shortWorkspaceStructureCoordinator.theProjectWasUpdatedElsewhereAndHasBeenReloaded"
            )
          );
        } else {
          notifications.error(
            formatError(
              error,
              t(
                "shortWorkspaceStructureCoordinator.couldNotChangeThePlotStructure"
              )
            )
          );
        }
      }
    });
    if (!operation) completion.fail();
    await operation;
  }

  function requestCreateExpertSection(draftNode: ResourceTreeNode): void {
    const directory = resources.draftDirectoryForResourceId(draftNode.id);
    const source = resources.documentForResourceId(draftNode.id);
    if (!directory) return;
    if (directory.workspaceType === "academic") {
      openCreateAcademicSectionDialog(directory.workspaceId);
      return;
    }
    if (
      (source?.workspaceType !== "short" &&
        source?.workspaceType !== "script") ||
      source.stageId !== "draft"
    ) {
      return;
    }
    const unitLabel =
      source.workspaceType === "script"
        ? t("workspaceResourceCoordinator.episode")
        : t("workspaceResourceCoordinator.section");
    if (
      draftNode.stageCategoryId !== "draft" ||
      expertDraftMutationBlocked(source) ||
      source.readOnly ||
      state.mutationPending.value ||
      !options.api() ||
      disposed
    ) {
      notifications.info(
        t(
          "shortWorkspaceStructureCoordinator.aNewCannotBeAddedToTheManuscriptYet",
          { unitLabel: unitLabel }
        )
      );
      return;
    }
    if (directory.sections.length >= 100) {
      notifications.warning(
        t(
          "shortWorkspaceStructureCoordinator.aManuscriptSupportsUpToItemsOfType",
          { unitLabel: unitLabel }
        )
      );
      return;
    }
    pendingExpertSectionCreation.value = {
      draftDirectoryId: directory.id,
      workspaceType: directory.workspaceType,
      suggestedTitle: suggestedDraftSectionTitle(
        directory.workspaceType,
        directory.sections.map((section) => section.id)
      )
    };
  }

  async function addExpertSection(draftNode: ResourceTreeNode): Promise<void> {
    requestCreateExpertSection(draftNode);
  }

  function closeCreateExpertSectionDialog(): void {
    if (ownedPendingCount === 0) pendingExpertSectionCreation.value = null;
  }

  async function confirmCreateExpertSection(title: string): Promise<void> {
    const target = pendingExpertSectionCreation.value;
    if (!target) return;
    const initialDirectory = catalog.projection.value?.draftDirectories.find(
      (candidate) => candidate.id === target.draftDirectoryId
    );
    if (!initialDirectory) {
      if (pendingExpertSectionCreation.value === target) {
        pendingExpertSectionCreation.value = null;
      }
      notifications.warning(
        t("shortWorkspaceStructureCoordinator.thisManuscriptNoLongerExists")
      );
      return;
    }
    const bookId = initialDirectory.workspaceId;
    const api = options.api();
    if (!api) return;
    const operation = enqueueWorkspaceMutation(bookId, async (context) => {
      if (!(await prepareBookStructureMutation(bookId))) return;
      const directory = catalog.projection.value?.draftDirectories.find(
        (candidate) => candidate.id === target.draftDirectoryId
      );
      const draftNode = directory
        ? resources.resourceNode(directory.id)
        : undefined;
      const source = draftNode
        ? resources.documentForResourceId(draftNode.id)
        : undefined;
      const unitLabel =
        target.workspaceType === "script"
          ? t("workspaceResourceCoordinator.episode")
          : t("workspaceResourceCoordinator.section");
      if (!directory || !draftNode || !source) {
        if (canPublish(context)) {
          if (pendingExpertSectionCreation.value === target) {
            pendingExpertSectionCreation.value = null;
          }
          notifications.warning(
            t("shortWorkspaceStructureCoordinator.thisManuscriptNoLongerExists")
          );
        }
        return;
      }
      if (
        draftNode.stageCategoryId !== "draft" ||
        expertDraftMutationBlocked(source) ||
        source.readOnly
      ) {
        if (canPublish(context)) {
          notifications.info(
            t(
              "shortWorkspaceStructureCoordinator.aNewCannotBeAddedToTheManuscriptYet",
              { unitLabel: unitLabel }
            )
          );
        }
        return;
      }
      if (directory.sections.length >= 100) {
        if (canPublish(context)) {
          notifications.warning(
            t(
              "shortWorkspaceStructureCoordinator.aManuscriptSupportsUpToItemsOfType",
              { unitLabel: unitLabel }
            )
          );
        }
        return;
      }
      const authoritativeBook = catalog.findBook(bookId);
      if (
        !authoritativeBook ||
        authoritativeBook.bookType === "wemedia" ||
        authoritativeBook.bookType === "academic" ||
        authoritativeBook.projectRevision === undefined
      ) {
        if (canPublish(context)) {
          notifications.error(
            t(
              "shortWorkspaceStructureCoordinator.theCurrentProjectHasNoVersionIdentifierManuscriptStructure"
            )
          );
        }
        return;
      }
      if (disposed) return;
      try {
        const added = await api.createDraftSection({
          bookId,
          title,
          ...(directory.sections.at(-1)
            ? { afterSectionId: directory.sections.at(-1)!.id }
            : {}),
          baseProjectRevision: authoritativeBook.projectRevision
        });
        await catalog.refresh();
        if (!canPublish(context)) return;
        state.selectedResourceId.value = directory.id;
        state.activeCreationResourceId.value = directory.id;
        state.selectedExpertSectionIds.value = {
          ...state.selectedExpertSectionIds.value,
          [directory.id]: added.id
        };
        state.selectedDraftFileKinds.value = {
          ...state.selectedDraftFileKinds.value,
          [directory.id]: "body"
        };
        if (pendingExpertSectionCreation.value === target) {
          pendingExpertSectionCreation.value = null;
        }
        notifications.success(
          t(
            "shortWorkspaceStructureCoordinator.createdAndSavedItInTheManuscriptFolder",
            { title: added.title }
          )
        );
      } catch (error: unknown) {
        if (catalog.isConflict(error)) await catalog.refresh();
        if (!canPublish(context)) return;
        if (catalog.isConflict(error)) {
          notifications.warning(
            t(
              "shortWorkspaceStructureCoordinator.theProjectWasUpdatedElsewhereAndHasBeenReloaded"
            )
          );
        } else {
          notifications.error(
            formatError(
              error,
              t(
                "shortWorkspaceStructureCoordinator.couldNotCreateTheManuscript",
                { unitLabel: unitLabel }
              )
            )
          );
        }
      }
    });
    if (!operation)
      notifications.info(
        t(
          "shortWorkspaceStructureCoordinator.theCurrentProjectIsBeingUpdatedPleaseWait"
        )
      );
    await operation;
  }

  async function addExpertSectionFromEditor(): Promise<void> {
    const directory = resources.draftDirectoryForResourceId(
      state.selectedResourceId.value
    );
    if (!directory) return;
    if (directory.workspaceType === "academic") {
      const currentSectionId = resources.activeExpertSectionId.value;
      const currentSection = directory.sections.find(
        (candidate) => candidate.id === currentSectionId
      );
      openCreateAcademicSectionDialog(
        directory.workspaceId,
        currentSection?.chapterId,
        currentSection?.id
      );
      return;
    }
    if (directory.workspaceType !== "short") return;
    const draftNode = resources.resourceNode(directory.id);
    if (!draftNode) {
      notifications.info(
        t(
          "shortWorkspaceStructureCoordinator.aNewSectionCannotBeAddedToTheManuscript"
        )
      );
      return;
    }
    await addExpertSection(draftNode);
  }

  async function executeDraftSectionMove(moveOptions: {
    bookId: string;
    initialDirectoryId: string;
    sectionId: string;
    target:
      | { direction: "up" | "down" }
      | { anchorSectionId: string; position: "before" | "after" };
    selectAfterMove?: boolean;
  }): Promise<void> {
    const api = options.api();
    if (!api) return;
    const { bookId, initialDirectoryId, sectionId, target, selectAfterMove } =
      moveOptions;
    const operation = enqueueWorkspaceMutation(bookId, async (context) => {
      if (!(await prepareBookStructureMutation(bookId))) return;
      const directory = catalog.projection.value?.draftDirectories.find(
        (candidate) => candidate.id === initialDirectoryId
      );
      const section = directory?.sections.find(
        (candidate) => candidate.id === sectionId
      );
      const anchor =
        "anchorSectionId" in target
          ? directory?.sections.find(
              (candidate) => candidate.id === target.anchorSectionId
            )
          : section;
      const source = section
        ? state.documents.value.find(
            (document) => document.id === section.bodyDocumentId
          )
        : undefined;
      if (!directory || !section || !anchor || !source) {
        if (canPublish(context)) {
          notifications.warning(
            t(
              "shortWorkspaceStructureCoordinator.thisManuscriptSectionNoLongerExistsTheListHas"
            )
          );
        }
        return;
      }
      const unitLabel =
        directory.workspaceType === "script"
          ? t("workspaceResourceCoordinator.episode")
          : t("workspaceResourceCoordinator.section");
      if (expertDraftMutationBlocked(source)) {
        if (canPublish(context)) {
          notifications.info(
            t(
              "shortWorkspaceStructureCoordinator.theCurrentIsBeingProcessedOrSavedWaitBefore",
              { unitLabel: unitLabel }
            )
          );
        }
        return;
      }
      if ("direction" in target) {
        const currentIndex = directory.sections.findIndex(
          (candidate) => candidate.id === section.id
        );
        const targetIndex =
          target.direction === "up" ? currentIndex - 1 : currentIndex + 1;
        if (targetIndex < 0 || targetIndex >= directory.sections.length) return;
      } else if (section.id === anchor.id) {
        return;
      }
      const authoritativeBook = catalog.findBook(bookId);
      if (
        !authoritativeBook ||
        authoritativeBook.bookType === "wemedia" ||
        authoritativeBook.bookType === "academic" ||
        authoritativeBook.projectRevision === undefined
      ) {
        if (canPublish(context)) {
          notifications.error(
            t(
              "shortWorkspaceStructureCoordinator.theCurrentProjectHasNoVersionIdentifierItsManuscript"
            )
          );
        }
        return;
      }
      if (disposed) return;
      try {
        const result = await api.moveDraftSection({
          bookId,
          sectionId: section.id,
          baseProjectRevision: authoritativeBook.projectRevision,
          ...("direction" in target
            ? { direction: target.direction }
            : { anchorSectionId: anchor.id, position: target.position })
        });
        if (!result.moved) return;
        await catalog.refresh();
        if (!canPublish(context)) return;
        if (selectAfterMove && "direction" in target) {
          state.selectedResourceId.value = directory.id;
          state.activeCreationResourceId.value = directory.id;
          state.selectedExpertSectionIds.value = {
            ...state.selectedExpertSectionIds.value,
            [directory.id]: section.id
          };
          notifications.success(
            t("shortWorkspaceStructureCoordinator.message", {
              value:
                target.direction === "up"
                  ? t("proposalCoordinator.moveUp")
                  : t("proposalCoordinator.moveDown"),
              title: section.title
            })
          );
        }
      } catch (error: unknown) {
        if (catalog.isConflict(error)) await catalog.refresh();
        if (!canPublish(context)) return;
        if (catalog.isConflict(error)) {
          notifications.warning(
            t(
              "shortWorkspaceStructureCoordinator.theProjectWasUpdatedElsewhereAndHasBeenReloaded"
            )
          );
        } else {
          notifications.error(
            formatError(
              error,
              t("shortWorkspaceStructureCoordinator.couldNotReorderThe", {
                unitLabel: unitLabel
              })
            )
          );
        }
      }
    });
    if (!operation)
      notifications.info(
        t(
          "shortWorkspaceStructureCoordinator.theCurrentProjectIsBeingUpdatedPleaseWait"
        )
      );
    await operation;
  }

  async function moveExpertSection(
    action: "move-up" | "move-down",
    node: ResourceTreeNode
  ): Promise<void> {
    if (!node.expertSectionId) return;
    const initialDirectory = resources.draftDirectoryForResourceId(node.id);
    if (!initialDirectory) return;
    await executeDraftSectionMove({
      bookId: initialDirectory.workspaceId,
      initialDirectoryId: initialDirectory.id,
      sectionId: node.expertSectionId,
      target: { direction: action === "move-up" ? "up" : "down" },
      selectAfterMove: true
    });
  }

  async function reorderExpertSection(
    bookId: string,
    sectionId: string,
    anchorSectionId: string,
    position: "before" | "after"
  ): Promise<void> {
    const initialDirectory = catalog.projection.value?.draftDirectories.find(
      (candidate) => candidate.workspaceId === bookId
    );
    if (!initialDirectory) return;
    await executeDraftSectionMove({
      bookId,
      initialDirectoryId: initialDirectory.id,
      sectionId,
      target: { anchorSectionId, position }
    });
  }

  async function reorderShortTreeNode(
    payload: Extract<
      CreationTreeReorderPayload,
      {
        kind:
          "short-plot-stage" | "short-character-item" | "short-draft-section";
      }
    >
  ): Promise<void> {
    const noopCompletion: ShortStructureMutationCompletion = {
      succeed: () => undefined,
      fail: () => undefined
    };
    if (payload.kind === "short-plot-stage") {
      await mutatePlotStructure(
        {
          type: "reorder",
          stageId: payload.stageId,
          anchorId: payload.anchorId,
          position: payload.position
        },
        noopCompletion,
        payload.bookId
      );
      return;
    }
    if (payload.kind === "short-character-item") {
      await mutateCharacterStructure(
        {
          type: "reorderItem",
          itemId: payload.itemId,
          anchorId: payload.anchorId,
          position: payload.position
        },
        noopCompletion,
        payload.bookId
      );
      return;
    }
    await reorderExpertSection(
      payload.bookId,
      payload.sectionId,
      payload.anchorSectionId,
      payload.position
    );
  }

  function removeExpertSectionFromEditor(): void {
    const directory = resources.draftDirectoryForResourceId(
      state.selectedResourceId.value
    );
    if (!directory) return;
    if (directory.workspaceType === "academic") {
      const sectionId = resources.activeExpertSectionId.value;
      const section = directory.sections.find(
        (candidate) => candidate.id === sectionId
      );
      if (!section) return;
      openDeleteAcademicSectionDialog({
        bookId: directory.workspaceId,
        sectionId: section.id,
        title: section.title,
        wordCountRequirement: section.wordCountRequirement,
        ...(section.chapterId ? { chapterId: section.chapterId } : {})
      });
      return;
    }
    if (directory.workspaceType !== "short") return;
    const sectionId = resources.activeExpertSectionId.value;
    if (!sectionId) {
      notifications.warning(
        t("shortWorkspaceStructureCoordinator.selectASectionFirst")
      );
      return;
    }
    const draftNode = resources.resourceNode(directory.id);
    const sectionNode = draftNode?.children?.find(
      (child) => child.expertSectionId === sectionId
    );
    if (!sectionNode) {
      notifications.warning(
        t(
          "shortWorkspaceStructureCoordinator.thisSectionNoLongerExistsTheListHasBeen"
        )
      );
      return;
    }
    requestRemoveExpertSection(sectionNode);
  }

  function requestRemoveExpertSection(node: ResourceTreeNode): void {
    if (!node.expertSectionId) return;
    const directory = resources.draftDirectoryForResourceId(node.id);
    const section = directory?.sections.find(
      (candidate) => candidate.id === node.expertSectionId
    );
    if (!directory || !section) {
      notifications.warning(
        t("shortWorkspaceStructureCoordinator.thisNoLongerExists", {
          value:
            directory?.workspaceType === "script"
              ? t("workspaceResourceCoordinator.episode")
              : t("workspaceResourceCoordinator.section")
        })
      );
      return;
    }
    if (directory.sections.length <= 1) {
      notifications.warning(
        t(
          "shortWorkspaceStructureCoordinator.theManuscriptMustRetainAtLeastOne",
          {
            value:
              directory.workspaceType === "script"
                ? t("workspaceResourceCoordinator.episode")
                : t("workspaceResourceCoordinator.section")
          }
        )
      );
      return;
    }
    if (state.mutationPending.value || disposed) {
      notifications.info(
        t(
          "shortWorkspaceStructureCoordinator.theCurrentProjectIsBeingUpdatedPleaseWait"
        )
      );
      return;
    }
    if (directory.workspaceType === "academic") {
      openDeleteAcademicSectionDialog({
        bookId: directory.workspaceId,
        sectionId: section.id,
        title: section.title,
        wordCountRequirement: section.wordCountRequirement,
        ...(section.chapterId ? { chapterId: section.chapterId } : {})
      });
      return;
    }
    const body = resources.draftFileDocument(directory, section.id, "body");
    const characterState = resources.draftFileDocument(
      directory,
      section.id,
      "character-state"
    );
    pendingExpertSectionDeletion.value = {
      workspaceId: directory.workspaceId,
      draftDirectoryId: directory.id,
      sectionId: section.id,
      sectionTitle: section.title,
      workspaceType: directory.workspaceType,
      hasContent: Boolean(
        (body && resources.liveDocument(body).content.trim()) ||
        (characterState &&
          resources.liveDocument(characterState).content.trim()) ||
        section.wordCountRequirement.trim()
      )
    };
  }

  function closeRemoveExpertSectionDialog(): void {
    if (ownedPendingCount === 0) pendingExpertSectionDeletion.value = null;
  }

  async function confirmRemoveExpertSection(): Promise<void> {
    const target = pendingExpertSectionDeletion.value;
    if (!target) return;
    const api = options.api();
    if (!api) return;
    const operation = enqueueWorkspaceMutation(
      target.workspaceId,
      async (context) => {
        if (!(await prepareBookStructureMutation(target.workspaceId))) return;
        const directory = catalog.projection.value?.draftDirectories.find(
          (candidate) => candidate.id === target.draftDirectoryId
        );
        const section = directory?.sections.find(
          (candidate) => candidate.id === target.sectionId
        );
        const source = section
          ? state.documents.value.find(
              (document) => document.id === section.bodyDocumentId
            )
          : undefined;
        if (!directory || !section || !source) {
          if (canPublish(context)) {
            if (pendingExpertSectionDeletion.value === target) {
              pendingExpertSectionDeletion.value = null;
            }
            notifications.warning(
              t(
                "shortWorkspaceStructureCoordinator.thisManuscriptNoLongerExists"
              )
            );
          }
          return;
        }
        if (directory.sections.length <= 1) {
          if (canPublish(context)) {
            notifications.warning(
              t(
                "shortWorkspaceStructureCoordinator.theManuscriptMustRetainAtLeastOne",
                {
                  value:
                    directory.workspaceType === "script"
                      ? t("workspaceResourceCoordinator.episode")
                      : t("workspaceResourceCoordinator.section")
                }
              )
            );
          }
          return;
        }
        if (expertDraftMutationBlocked(source)) {
          if (canPublish(context)) {
            notifications.info(
              t(
                "shortWorkspaceStructureCoordinator.theCurrentIsBeingProcessedOrSavedWaitBefore2",
                {
                  value:
                    target.workspaceType === "script"
                      ? t("workspaceResourceCoordinator.episode")
                      : t("workspaceResourceCoordinator.section")
                }
              )
            );
          }
          return;
        }
        const removedIndex = directory.sections.findIndex(
          (candidate) => candidate.id === target.sectionId
        );
        const fallbackSections = directory.sections.filter(
          (candidate) => candidate.id !== target.sectionId
        );
        const fallbackSection =
          fallbackSections[Math.min(removedIndex, fallbackSections.length - 1)];
        const authoritativeBook = catalog.findBook(target.workspaceId);
        if (
          !authoritativeBook ||
          authoritativeBook.projectRevision === undefined
        ) {
          if (canPublish(context)) {
            notifications.error(
              t(
                "shortWorkspaceStructureCoordinator.theCurrentProjectHasNoVersionIdentifierItsManuscript2"
              )
            );
          }
          return;
        }
        if (disposed) return;
        try {
          const deleted = await api.deleteDraftSection({
            bookId: target.workspaceId,
            sectionId: target.sectionId,
            baseProjectRevision: authoritativeBook.projectRevision
          });
          if (!deleted.deleted) {
            throw new Error(
              t("shortWorkspaceStructureCoordinator.thisNoLongerExists2", {
                value:
                  target.workspaceType === "script"
                    ? t("workspaceResourceCoordinator.episode")
                    : t("shortWorkspaceStructureCoordinator.manuscriptSection")
              })
            );
          }

          // This cleanup is part of the durable mutation result and must run
          // even when the renderer begins disposal while I/O is in flight.
          const nextDrafts = { ...state.drafts.value };
          delete nextDrafts[section.bodyDocumentId];
          delete nextDrafts[section.characterStateDocumentId];
          state.drafts.value = nextDrafts;
          for (const conversationKey of legacyDraftSectionConversationKeys(
            target.workspaceId,
            target.sectionId
          )) {
            conversations.remove(conversationKey, { clearPersistence: true });
          }
          await catalog.refresh();
          if (!canPublish(context)) return;
          state.selectedResourceId.value = directory.id;
          state.activeCreationResourceId.value = directory.id;
          if (fallbackSection) {
            state.selectedExpertSectionIds.value = {
              ...state.selectedExpertSectionIds.value,
              [directory.id]: fallbackSection.id
            };
          }
          state.selectedDraftFileKinds.value = {
            ...state.selectedDraftFileKinds.value,
            [directory.id]: "body"
          };
          if (pendingExpertSectionDeletion.value === target) {
            pendingExpertSectionDeletion.value = null;
          }
          notifications.success(
            t(
              "shortWorkspaceStructureCoordinator.deletedAndItsCharacterStateFiles",
              { sectionTitle: target.sectionTitle }
            )
          );
        } catch (error: unknown) {
          if (catalog.isConflict(error)) await catalog.refresh();
          if (!canPublish(context)) return;
          if (catalog.isConflict(error)) {
            notifications.warning(
              t(
                "shortWorkspaceStructureCoordinator.theProjectWasUpdatedElsewhereAndHasBeenReloaded"
              )
            );
          } else {
            notifications.error(
              formatError(
                error,
                t("shortWorkspaceStructureCoordinator.couldNotDeleteThe", {
                  value:
                    target.workspaceType === "script"
                      ? t("workspaceResourceCoordinator.episode")
                      : t(
                          "shortWorkspaceStructureCoordinator.manuscriptSection"
                        )
                })
              )
            );
          }
        }
      }
    );
    if (!operation)
      notifications.info(
        t(
          "shortWorkspaceStructureCoordinator.theCurrentProjectIsBeingUpdatedPleaseWait"
        )
      );
    await operation;
  }

  async function dispose(): Promise<void> {
    if (disposePromise) return disposePromise;
    if (disposed) return;
    disposed = true;
    characterSelectionEpoch += 1;
    plotDialogRequestEpoch += 1;
    for (const bookId of workspaceMutationEpochs.keys()) workspaceEpoch(bookId);
    disposePromise = (async () => {
      await drain();
      plotStructureBookId.value = null;
      characterItemDialog.value = null;
      pendingExpertSectionCreation.value = null;
      pendingExpertSectionDeletion.value = null;
    })();
    await disposePromise;
  }

  return {
    plotStructureBookId,
    plotStructureBook,
    characterItemDialog,
    pendingExpertSectionCreation,
    pendingExpertSectionDeletion,
    legacyDraftSectionConversationKeys,
    prepareBookMutation: prepareBookStructureMutation,
    duplicateCatalogBook,
    openPlotStructureDialog,
    closePlotStructureDialog,
    mutateCharacterStructure,
    mutateWeMediaStages,
    mutatePlotStructure,
    selectCharacterItemTab,
    addCharacterItemFromEditor,
    deleteCharacterItemFromEditor,
    requestCreateCharacterItem,
    handleCharacterItemAction,
    closeCharacterItemDialog,
    submitCharacterItemDialog,
    addExpertSection,
    closeCreateExpertSectionDialog,
    confirmCreateExpertSection,
    addExpertSectionFromEditor,
    moveExpertSection,
    reorderShortTreeNode,
    removeExpertSectionFromEditor,
    requestRemoveExpertSection,
    closeRemoveExpertSectionDialog,
    confirmRemoveExpertSection,
    drain,
    dispose
  };
}
