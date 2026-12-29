import {
  acquireBookLifecycleLease,
  type BookLifecyclePendingLease
} from "./book-lifecycle-operations";
import {
  bookBindingsTarget,
  type BookBindingsTarget
} from "../stores/bookBindingsDialog";
import { formatError, getErrorCode } from "../i18n/errors";
import { createScopedTranslator } from "../i18n";
import { createShortWorkspaceContentRevision } from "@deepwrite/contracts";
import type {
  CreateLongBookInput,
  LongImportContinuationInput,
  LongLegacySyncModule,
  LongOpenBookResult
} from "@deepwrite/contracts";
import type { Ref } from "vue";
import { systemEventCenter } from "../events/systemEventCenter";
import { subscribeWritingContextUpdated } from "./writingContextSync";

import type { LongBookResourceNodeActionPayload } from "../types/workspace";
import {
  createLongContinuitySelection,
  longBookResourceId,
  replaceLongBookSummary,
  type LongStructureMutationCompletion
} from "../types/longWorkspace";
import { longNavigationNodeId } from "../utils/longWorkspaceResourceTree";
import type { LongManuscriptExportRequest } from "../utils/longManuscriptExport";

import type {
  MaybePromise,
  PendingLane,
  LongBookLifecycleCoordinatorOptions
} from "./longBookLifecycleTypes";
export type * from "./longBookLifecycleTypes";
import { useLongConflictResolution } from "./useLongConflictResolution";
import { createLongManuscriptExportFlow } from "./useLongManuscriptExportFlow";
import { disposeLongBookRemovalRuntime } from "./book-removal-runtime";
import type { BookAgentTeamChoice } from "../components/WorkspaceDialogLayer.types";
import {
  bindCreatedBookAgentTeams,
  copyBookAgentTeamBinding
} from "./useBookAgentTeamBinding";

const t = createScopedTranslator("workspace");

type PendingLease = BookLifecyclePendingLease<PendingLane>;

/**
 * Owns long-book creation/import and whole-book lifecycle mutations.
 * Generic resource dispatch, navigation and structure transactions deliberately
 * remain outside this boundary.
 */
export function useLongBookLifecycleCoordinator(
  options: LongBookLifecycleCoordinatorOptions
) {
  const {
    catalog,
    conversations,
    manuscript,
    notifications: uiMessage,
    resources,
    scheduler,
    session,
    state,
    workflow
  } = options;

  let disposed = false;
  let disposePromise: Promise<void> | null = null;
  let pendingRequestClock = 0;
  let dialogRequestEpoch = 0;
  let bindingsTarget: BookBindingsTarget | null = null;
  const ownedPendingLeases = new Map<PendingLane, PendingLease>();
  const dialogTargetRequests = new WeakMap<object, number>();
  const inFlightOperations = new Set<Promise<unknown>>();

  function pendingRef(lane: PendingLane): Ref<boolean> {
    if (lane === "mutation") return state.mutationPending;
    if (lane === "book-action") return state.bookActionPending;
    return state.manuscriptExportPending;
  }

  function acquirePendingLease(lane: PendingLane): PendingLease | null {
    if (disposed) return null;
    return acquireBookLifecycleLease(
      ownedPendingLeases,
      lane,
      pendingRef(lane),
      () => ++pendingRequestClock
    );
  }

  function leaseIsCurrent(lease: PendingLease): boolean {
    return !disposed && ownedPendingLeases.get(lease.lane) === lease;
  }

  function releasePendingLease(lease: PendingLease): void {
    if (ownedPendingLeases.get(lease.lane) !== lease) return;
    ownedPendingLeases.delete(lease.lane);
    lease.pending.value = false;
  }

  async function runTracked<Value>(task: () => Promise<Value>): Promise<Value> {
    const operation = task();
    inFlightOperations.add(operation);
    try {
      return await operation;
    } finally {
      inFlightOperations.delete(operation);
    }
  }

  async function runWithLease<Value>(
    lease: PendingLease,
    task: () => Promise<Value>
  ): Promise<Value> {
    return runTracked(async () => {
      try {
        return await task();
      } finally {
        releasePendingLease(lease);
      }
    });
  }

  function issueTrackedBackground(task: () => MaybePromise<unknown>): void {
    if (disposed) return;
    const operation = Promise.resolve()
      .then(task)
      .catch(() => undefined);
    inFlightOperations.add(operation);
    void operation.finally(() => inFlightOperations.delete(operation));
  }

  function beginDialogRequest(): number | null {
    if (disposed) return null;
    return ++dialogRequestEpoch;
  }

  function markDialogTarget<Value extends object>(
    target: Value,
    requestId: number
  ): Value {
    dialogTargetRequests.set(target, requestId);
    return target;
  }

  function requestForTarget(target: object): number {
    return dialogTargetRequests.get(target) ?? dialogRequestEpoch;
  }

  function dialogRequestIsCurrent(requestId: number): boolean {
    return !disposed && dialogRequestEpoch === requestId;
  }

  function targetIsCurrent<Value extends object>(
    targetRef: Ref<Value | null>,
    target: Value,
    requestId = requestForTarget(target)
  ): boolean {
    return dialogRequestIsCurrent(requestId) && targetRef.value === target;
  }

  function cancelDialogRequests(): void {
    dialogRequestEpoch += 1;
  }

  function clearRefreshStatusFor(bookId: string): void {
    if (state.refreshStatus.value?.bookId === bookId) {
      state.refreshStatus.value = null;
    }
  }

  function publishOpenedBookResult(opened: LongOpenBookResult): void {
    session.invalidateWorkspaceRefresh(opened.book.id);
    clearRefreshStatusFor(opened.book.id);
    state.longBooks.value = replaceLongBookSummary(
      state.longBooks.value,
      opened.summary
    );
    if (state.activeBookId.value !== opened.book.id) return;
    state.workspaceIndex.value = opened.book.workspaceIndex;
  }

  function activateLongBookWorkspace(opened: LongOpenBookResult): void {
    if (disposed) return;
    issueTrackedBackground(() => session.loadAgentSettings());
    session.activateOpenedBook(opened);
    state.selectedResourceId.value = longBookResourceId(opened.book.id);
    resources.showConversation();
    resources.revealEditor();
  }

  function createLongBook({
    linkedAgentTeamIds,
    ...input
  }: CreateLongBookInput & BookAgentTeamChoice): Promise<void> {
    const api = options.api();
    if (!api) {
      uiMessage.warning(
        t(
          "longBookLifecycleCoordinator.theBrowserPreviewCannotSaveNovelsCreateThemIn"
        )
      );
      return Promise.resolve();
    }
    const lease = acquirePendingLease("mutation");
    if (!lease) return Promise.resolve();
    return runWithLease(lease, async () => {
      try {
        if (!(await session.saveActiveEditorBeforeLeaving())) return;
        if (!leaseIsCurrent(lease)) return;
        const opened = await api.create(input);
        if (opened) {
          await bindCreatedBookAgentTeams(
            opened.book.id,
            "long",
            linkedAgentTeamIds
          );
        }
        if (!opened || !leaseIsCurrent(lease)) return;
        state.createBookDialogOpen.value = false;
        activateLongBookWorkspace(opened);
        await catalog.loadBookList({ force: true });
        if (!leaseIsCurrent(lease)) return;
        await catalog.refreshWorkspaceDirectory();
        if (!leaseIsCurrent(lease)) return;
        uiMessage.success(
          t("longBookLifecycleCoordinator.createdNovel", {
            title: opened.book.title
          })
        );
      } catch (error: unknown) {
        if (leaseIsCurrent(lease)) {
          uiMessage.error(
            formatError(
              error,
              t("longBookLifecycleCoordinator.failedToCreateNovel")
            )
          );
        }
      }
    });
  }

  function openExistingLongBook(): Promise<void> {
    const api = options.api();
    if (!api) {
      uiMessage.warning(
        t(
          "longBookLifecycleCoordinator.theBrowserPreviewCannotOpenLocalNovelsUseThe"
        )
      );
      return Promise.resolve();
    }
    const lease = acquirePendingLease("mutation");
    if (!lease) return Promise.resolve();
    return runWithLease(lease, async () => {
      try {
        if (!(await session.saveActiveEditorBeforeLeaving())) return;
        if (!leaseIsCurrent(lease)) return;
        const opened = await api.openExisting();
        if (!opened || !leaseIsCurrent(lease)) return;
        activateLongBookWorkspace(opened);
        await catalog.loadBookList({ force: true });
        if (leaseIsCurrent(lease)) {
          uiMessage.success(
            t("longBookLifecycleCoordinator.openedNovel", {
              title: opened.book.title
            })
          );
        }
      } catch (error: unknown) {
        if (leaseIsCurrent(lease)) {
          uiMessage.error(
            formatError(
              error,
              t("longBookLifecycleCoordinator.failedToOpenExistingNovel")
            )
          );
        }
      }
    });
  }

  function chooseContinuationImportSource(): Promise<void> {
    const api = options.api();
    if (!api) {
      uiMessage.warning(
        t(
          "longBookLifecycleCoordinator.theBrowserPreviewCannotImportLocalTxtChaptersUse"
        )
      );
      return Promise.resolve();
    }
    const lease = acquirePendingLease("mutation");
    const requestId = lease ? beginDialogRequest() : null;
    if (!lease || requestId === null) return Promise.resolve();
    return runWithLease(lease, async () => {
      try {
        if (!(await session.saveActiveEditorBeforeLeaving())) return;
        if (!leaseIsCurrent(lease) || !dialogRequestIsCurrent(requestId))
          return;
        const preview = await api.chooseContinuationImportSource();
        if (
          !preview ||
          !leaseIsCurrent(lease) ||
          !dialogRequestIsCurrent(requestId)
        ) {
          return;
        }
        state.continuationImportPreview.value = markDialogTarget(
          preview,
          requestId
        );
        if (preview.warnings.length > 0) {
          uiMessage.info(
            t(
              "longBookLifecycleCoordinator.chapterScanCompleteReviewTheOrderingNoticesInThe"
            )
          );
        }
      } catch (error: unknown) {
        if (leaseIsCurrent(lease) && dialogRequestIsCurrent(requestId)) {
          uiMessage.error(
            formatError(
              error,
              t(
                "longBookLifecycleCoordinator.failedToScanTheChapterFolderForContinuation"
              )
            )
          );
        }
      }
    });
  }

  function importPortableLongBook(): Promise<void> {
    const api = options.api();
    if (!api) {
      uiMessage.warning(
        t(
          "longBookLifecycleCoordinator.theBrowserPreviewCannotImportPortableNovelsUseThe"
        )
      );
      return Promise.resolve();
    }
    const lease = acquirePendingLease("mutation");
    if (!lease) return Promise.resolve();
    return runWithLease(lease, async () => {
      try {
        if (!(await session.saveActiveEditorBeforeLeaving())) return;
        if (!leaseIsCurrent(lease)) return;
        const imported = await api.importPortable();
        if (!imported || !leaseIsCurrent(lease)) return;
        activateLongBookWorkspace(imported);
        await catalog.loadBookList({ force: true });
        if (leaseIsCurrent(lease)) {
          uiMessage.success(
            t("longBookLifecycleCoordinator.importedPortableNovel", {
              title: imported.book.title
            })
          );
        }
      } catch (error: unknown) {
        if (leaseIsCurrent(lease)) {
          uiMessage.error(
            formatError(
              error,
              t("longBookLifecycleCoordinator.failedToImportPortableNovel")
            )
          );
        }
      }
    });
  }

  function confirmContinuationImport(
    input: LongImportContinuationInput
  ): Promise<void> {
    const api = options.api();
    const preview = state.continuationImportPreview.value;
    if (!api || !preview || input.previewId !== preview.previewId) {
      return Promise.resolve();
    }
    const lease = acquirePendingLease("mutation");
    if (!lease) return Promise.resolve();
    const requestId = requestForTarget(preview);
    return runWithLease(lease, async () => {
      try {
        const imported = await api.importContinuation(input);
        if (!imported || !leaseIsCurrent(lease)) return;
        const targetCurrent = targetIsCurrent(
          state.continuationImportPreview,
          preview,
          requestId
        );
        if (targetCurrent) {
          state.continuationImportPreview.value = null;
          activateLongBookWorkspace(imported);
        }
        await catalog.loadBookList({ force: true });
        if (!leaseIsCurrent(lease)) return;
        await catalog.refreshWorkspaceDirectory();
        if (
          !leaseIsCurrent(lease) ||
          !targetCurrent ||
          !dialogRequestIsCurrent(requestId)
        ) {
          return;
        }
        const selection = createLongContinuitySelection(
          imported.summary,
          imported.book.workspaceIndex,
          imported.pendingChapterCardId
        );
        if (selection) {
          state.selectedResourceId.value = longNavigationNodeId(
            imported.book.id,
            selection.key
          );
          resources.revealEditor();
          await session.selectWorkspaceFile(selection);
        }
        if (leaseIsCurrent(lease) && dialogRequestIsCurrent(requestId)) {
          uiMessage.success(
            t(
              "longBookLifecycleCoordinator.importedNovelChaptersTheFinalChapterAwaitsAContinuity",
              {
                title: imported.book.title,
                importedChapterCount: imported.importedChapterCount
              }
            )
          );
        }
      } catch (error: unknown) {
        if (leaseIsCurrent(lease) && dialogRequestIsCurrent(requestId)) {
          uiMessage.error(
            formatError(
              error,
              t("longBookLifecycleCoordinator.failedToImportForContinuation")
            )
          );
        }
      }
    });
  }

  function closeContinuationImportDialog(): void {
    if (disposed || state.mutationPending.value) return;
    cancelDialogRequests();
    state.continuationImportPreview.value = null;
  }

  function duplicateLongBook(
    payload: LongBookResourceNodeActionPayload
  ): Promise<void> {
    const api = options.api();
    if (!api) return Promise.resolve();
    const bookId = payload.node.longBookId;
    const lease = acquirePendingLease("book-action");
    if (!lease) return Promise.resolve();
    return runWithLease(lease, async () => {
      try {
        if (
          state.activeBookId.value === bookId &&
          !(await session.saveActiveEditorChanges())
        ) {
          return;
        }
        if (!leaseIsCurrent(lease)) return;
        const duplicated = await api.duplicateBook({ bookId });
        await copyBookAgentTeamBinding(bookId, duplicated.book.id, "long");
        if (!leaseIsCurrent(lease)) return;
        await catalog.loadBookList({ force: true });
        if (!leaseIsCurrent(lease)) return;
        await scheduler.settleUi();
        if (!leaseIsCurrent(lease)) return;
        await resources.selectBook(duplicated.book.id);
        if (leaseIsCurrent(lease)) {
          uiMessage.success(
            t("catalogLibraryTransactionsCoordinator.copiedAs", {
              label: payload.node.label,
              title: duplicated.summary.title
            })
          );
        }
      } catch (error: unknown) {
        if (leaseIsCurrent(lease)) {
          uiMessage.error(
            formatError(
              error,
              t("longBookLifecycleCoordinator.failedToDuplicateNovel")
            )
          );
        }
      }
    });
  }

  function chooseLegacySyncSource(
    payload: LongBookResourceNodeActionPayload
  ): Promise<void> {
    const api = options.api();
    if (!api) return Promise.resolve();
    const bookId = payload.node.longBookId;
    const lease = acquirePendingLease("mutation");
    const requestId = lease ? beginDialogRequest() : null;
    if (!lease || requestId === null) return Promise.resolve();
    return runWithLease(lease, async () => {
      try {
        const saved =
          state.activeBookId.value === bookId
            ? await session.saveActiveEditorChanges()
            : await session.saveActiveEditorBeforeLeaving(bookId);
        if (
          !saved ||
          !leaseIsCurrent(lease) ||
          !dialogRequestIsCurrent(requestId)
        ) {
          return;
        }
        if (
          state.activeBookId.value !== bookId ||
          !state.workspaceIndex.value
        ) {
          await session.openBook(bookId);
        }
        if (
          !leaseIsCurrent(lease) ||
          !dialogRequestIsCurrent(requestId) ||
          state.activeBookId.value !== bookId ||
          !state.workspaceIndex.value
        ) {
          return;
        }
        const preview = await api.chooseLegacySyncSource();
        if (
          !preview ||
          !leaseIsCurrent(lease) ||
          !dialogRequestIsCurrent(requestId)
        ) {
          return;
        }
        state.legacySyncResult.value = null;
        state.legacySyncPreview.value = markDialogTarget(preview, requestId);
      } catch (error: unknown) {
        if (leaseIsCurrent(lease) && dialogRequestIsCurrent(requestId)) {
          uiMessage.error(
            formatError(
              error,
              t("longBookLifecycleCoordinator.failedToReadTheLegacyArchive")
            )
          );
        }
      }
    });
  }

  function closeLegacySyncDialog(): void {
    if (disposed || state.mutationPending.value) return;
    cancelDialogRequests();
    state.legacySyncPreview.value = null;
    state.legacySyncResult.value = null;
  }

  function confirmLegacySync(modules: LongLegacySyncModule[]): Promise<void> {
    const api = options.api();
    const preview = state.legacySyncPreview.value;
    const bookId = state.activeBookId.value;
    if (!api || !preview || !bookId || modules.length === 0) {
      return Promise.resolve();
    }
    const lease = acquirePendingLease("mutation");
    if (!lease) return Promise.resolve();
    const requestId = requestForTarget(preview);
    return runWithLease(lease, async () => {
      try {
        if (!(await session.saveActiveEditorChanges())) return;
        if (
          !leaseIsCurrent(lease) ||
          !targetIsCurrent(state.legacySyncPreview, preview, requestId)
        ) {
          return;
        }
        if (!(await session.refreshActiveWorkspace(bookId))) {
          if (leaseIsCurrent(lease)) {
            uiMessage.error(
              t(
                "longBookLifecycleCoordinator.theNovelWorkspaceCouldNotBeReadNoSync"
              )
            );
          }
          return;
        }
        const summary = state.activeBookSummary.value;
        if (
          !leaseIsCurrent(lease) ||
          !targetIsCurrent(state.legacySyncPreview, preview, requestId) ||
          summary?.id !== bookId
        ) {
          return;
        }
        const result = await api.applyLegacySync({
          bookId,
          previewId: preview.previewId,
          modules: [...modules]
        });
        if (!leaseIsCurrent(lease)) return;
        const targetCurrent = targetIsCurrent(
          state.legacySyncPreview,
          preview,
          requestId
        );
        if (targetCurrent) state.legacySyncResult.value = result;
        await catalog.loadBookList({ force: true });
        if (
          !leaseIsCurrent(lease) ||
          !targetCurrent ||
          !dialogRequestIsCurrent(requestId)
        ) {
          return;
        }
        await session.refreshActiveWorkspace(bookId);
        if (
          leaseIsCurrent(lease) &&
          targetCurrent &&
          dialogRequestIsCurrent(requestId)
        ) {
          uiMessage.success(
            t(
              "longBookLifecycleCoordinator.syncedLegacyProjectIntoTheCurrentNovel",
              { sourceTitle: preview.sourceTitle }
            )
          );
        }
      } catch (error: unknown) {
        if (leaseIsCurrent(lease) && dialogRequestIsCurrent(requestId)) {
          uiMessage.error(
            formatError(
              error,
              t("longBookLifecycleCoordinator.failedToSyncLegacyProject")
            )
          );
        }
      }
    });
  }

  const exportFlow = createLongManuscriptExportFlow({
    api: options.api,
    state,
    session,
    manuscript,
    notifications: uiMessage,
    isDisposed: () => disposed,
    beginDialogRequest,
    markDialogTarget,
    requestForTarget,
    dialogRequestIsCurrent,
    targetIsCurrent,
    cancelDialogRequests,
    acquirePendingLease: (lane) => acquirePendingLease(lane),
    leaseIsCurrent,
    replaceOwnedLease(lease) {
      ownedPendingLeases.set(lease.lane, lease);
    },
    getOwnedExportLease: () => ownedPendingLeases.get("manuscript-export"),
    runWithLease
  });

  function openExportDialog(bookId: string, title: string): void {
    exportFlow.openExportDialog(bookId, title);
  }

  function closeLongExportDialog(): void {
    exportFlow.closeLongExportDialog();
  }

  function exportLongBookManuscript(
    request: LongManuscriptExportRequest
  ): Promise<void> {
    return exportFlow.exportLongBookManuscript(request);
  }

  function openRenameDialog(bookId: string, title: string): void {
    const requestId = beginDialogRequest();
    if (requestId === null) return;
    state.bookRenameTarget.value = markDialogTarget(
      { bookId, title },
      requestId
    );
  }

  function closeLongBookRenameDialog(): void {
    if (disposed) return;
    cancelDialogRequests();
    state.bookRenameTarget.value = null;
  }

  function renameLongBook(title: string): Promise<void> {
    const api = options.api();
    const target = state.bookRenameTarget.value;
    if (!api || !target) return Promise.resolve();
    const lease = acquirePendingLease("book-action");
    if (!lease) return Promise.resolve();
    const requestId = requestForTarget(target);
    return runWithLease(lease, async () => {
      try {
        if (state.activeBookId.value === target.bookId) {
          if (!(await session.saveActiveEditorChanges())) return;
          if (
            !leaseIsCurrent(lease) ||
            !targetIsCurrent(state.bookRenameTarget, target, requestId)
          ) {
            return;
          }
          if (!(await session.refreshActiveWorkspace(target.bookId))) {
            if (leaseIsCurrent(lease)) {
              uiMessage.error(
                t(
                  "longBookLifecycleCoordinator.theNovelWorkspaceCouldNotBeReadNoRename"
                )
              );
            }
            return;
          }
        } else {
          await catalog.loadBookList({ force: true });
        }
        if (
          !leaseIsCurrent(lease) ||
          !targetIsCurrent(state.bookRenameTarget, target, requestId)
        ) {
          return;
        }
        const summary = state.longBooks.value.find(
          ({ id }) => id === target.bookId
        );
        if (!summary) {
          state.bookRenameTarget.value = null;
          uiMessage.warning(
            t("longBookLifecycleCoordinator.theNovelToRenameWasNotFound")
          );
          return;
        }
        const updated = await api.rename({
          bookId: target.bookId,
          title
        });
        if (!leaseIsCurrent(lease)) return;
        publishOpenedBookResult(updated);
        const targetCurrent = targetIsCurrent(
          state.bookRenameTarget,
          target,
          requestId
        );
        if (targetCurrent) state.bookRenameTarget.value = null;
        await catalog.loadBookList({ force: true });
        if (
          leaseIsCurrent(lease) &&
          targetCurrent &&
          dialogRequestIsCurrent(requestId)
        ) {
          uiMessage.success(
            t("longBookLifecycleCoordinator.renamedTo", {
              title: target.title,
              title2: updated.summary.title
            })
          );
        }
      } catch (error: unknown) {
        if (leaseIsCurrent(lease) && dialogRequestIsCurrent(requestId)) {
          uiMessage.error(
            formatError(
              error,
              t("longBookLifecycleCoordinator.failedToRenameNovel")
            )
          );
        }
      }
    });
  }

  function openBindingsDialog(
    payload: LongBookResourceNodeActionPayload
  ): Promise<void> {
    const bookId = payload.node.longBookId;
    const requestId = beginDialogRequest();
    if (requestId === null) return Promise.resolve();
    return runTracked(async () => {
      const saved =
        state.activeBookId.value === bookId
          ? await session.saveActiveEditorChanges()
          : await session.saveActiveEditorBeforeLeaving(bookId);
      if (!saved || !dialogRequestIsCurrent(requestId)) return;
      state.selectedResourceId.value = payload.node.id;
      resources.showConversation();
      if (state.activeBookId.value !== bookId) {
        await session.openBook(bookId);
      }
      const summary = state.activeBookSummary.value;
      if (
        !dialogRequestIsCurrent(requestId) ||
        state.activeBookId.value !== bookId ||
        summary?.id !== bookId
      )
        return;

      const longLinksRevision = (
        targetSummary: typeof summary,
        domain: "material" | "skill"
      ) =>
        JSON.stringify({
          whole:
            domain === "material"
              ? targetSummary.linkedMaterialIdsByKind
              : targetSummary.linkedSkillIdsByKind,
          entries:
            domain === "material"
              ? (targetSummary.linkedMaterialEntries ?? null)
              : (targetSummary.linkedSkillEntries ?? null)
        });
      const baseline = {
        material: longLinksRevision(summary, "material"),
        skill: longLinksRevision(summary, "skill")
      };
      const binding: BookBindingsTarget = {
        bookId,
        title: summary.title,
        workspaceType: "long",
        initialMaterials: summary.linkedMaterialIdsByKind,
        initialSkills: summary.linkedSkillIdsByKind,
        initialMaterialEntries: summary.linkedMaterialEntries,
        initialSkillEntries: summary.linkedSkillEntries,
        async saveLibrary(change) {
          const api = options.api();
          if (
            !api ||
            bindingsTarget !== binding ||
            !dialogRequestIsCurrent(requestId) ||
            state.activeBookId.value !== bookId
          )
            return false;
          const lease = acquirePendingLease("book-action");
          if (!lease) return false;
          return runWithLease(lease, async () => {
            if (
              !(await session.saveActiveEditorChanges()) ||
              !(await session.refreshActiveWorkspace(bookId))
            )
              return false;
            const latest = state.activeBookSummary.value;
            if (
              !leaseIsCurrent(lease) ||
              bindingsTarget !== binding ||
              !dialogRequestIsCurrent(requestId) ||
              latest?.id !== bookId
            )
              return false;
            if (
              longLinksRevision(latest, change.domain) !==
              baseline[change.domain]
            ) {
              throw new Error(
                t(
                  "shortBookLifecycleCoordinator.theBookSLibraryLinksWereUpdatedElsewhereAnd"
                )
              );
            }
            const nextMaterialEntries =
              change.domain === "material"
                ? change.entries !== undefined
                  ? { linkedMaterialEntries: change.entries }
                  : latest.linkedMaterialEntries
                    ? { linkedMaterialEntries: {} }
                    : {}
                : latest.linkedMaterialEntries
                  ? { linkedMaterialEntries: latest.linkedMaterialEntries }
                  : {};
            const nextSkillEntries =
              change.domain === "skill"
                ? change.entries !== undefined
                  ? { linkedSkillEntries: change.entries }
                  : latest.linkedSkillEntries
                    ? { linkedSkillEntries: {} }
                    : {}
                : latest.linkedSkillEntries
                  ? { linkedSkillEntries: latest.linkedSkillEntries }
                  : {};
            const updated = await api.updateBindings({
              bookId,
              expectedUpdatedAt: latest.updatedAt,
              linkedMaterialIdsByKind:
                change.domain === "material"
                  ? change.linksByKind
                  : latest.linkedMaterialIdsByKind,
              linkedSkillIdsByKind:
                change.domain === "skill"
                  ? change.linksByKind
                  : latest.linkedSkillIdsByKind,
              ...nextMaterialEntries,
              ...nextSkillEntries,
              linkedResourceStageScopes: latest.linkedResourceStageScopes ?? {
                materials: {},
                skills: {}
              }
            });
            baseline[change.domain] = longLinksRevision(
              updated.summary,
              change.domain
            );
            if (leaseIsCurrent(lease)) {
              publishOpenedBookResult(updated);
              await catalog.loadBookList({ force: true });
            }
            return true;
          });
        },
        close() {
          if (bindingsTarget === binding) bindingsTarget = null;
        }
      };
      bindingsTarget = binding;
      bookBindingsTarget.value = binding;
    });
  }

  let contextRequestEpoch = 0;
  let contextTruncated = false;
  async function loadLongAgentsMd(
    bookId: string,
    dialogRequestId: number
  ): Promise<void> {
    const requestEpoch = ++contextRequestEpoch;
    const current = () =>
      dialogRequestIsCurrent(dialogRequestId) &&
      state.structureDialogOpen.value &&
      state.activeBookId.value === bookId &&
      requestEpoch === contextRequestEpoch;
    state.structureAgentsMdPending.value = true;
    const api = options.api();
    if (!api) {
      state.structureAgentsMdPending.value = false;
      uiMessage.warning(
        t(
          "longConversationCoordinator.theNovelWorkspaceIsNotConnectedInThisEnvironment"
        )
      );
      return;
    }
    try {
      const result = await api.readAgentsMd({ bookId });
      if (current()) {
        state.structureAgentsMd.value = result.content;
        contextTruncated = result.truncated;
      }
    } catch (error: unknown) {
      if (!current()) return;
      uiMessage.warning(
        error instanceof Error
          ? t("longBookLifecycleCoordinator.failedToReadNovelContext", {
              message: error.message
            })
          : t(
              "longBookLifecycleCoordinator.failedToReadNovelContextPleaseTryAgain"
            )
      );
      state.structureAgentsMd.value ??= "";
    } finally {
      if (current()) state.structureAgentsMdPending.value = false;
    }
  }

  const unsubscribeExternalChange = systemEventCenter.subscribe(
    "externalControl.resource_changed",
    ({ payload }) => {
      if (
        payload.domain === "work" &&
        state.structureDialogOpen.value &&
        state.activeBookId.value === payload.resourceId
      ) {
        void loadLongAgentsMd(payload.resourceId, dialogRequestEpoch);
      }
    }
  );
  const unsubscribeContextUpdated = subscribeWritingContextUpdated(
    (updatedBookId, nextContent) => {
      if (updatedBookId !== state.activeBookId.value) return;
      if (nextContent !== undefined) {
        contextRequestEpoch += 1;
        state.structureAgentsMd.value = nextContent;
        contextTruncated = false;
        state.structureAgentsMdPending.value = false;
      } else if (state.structureDialogOpen.value) {
        void loadLongAgentsMd(updatedBookId, dialogRequestEpoch);
      }
    }
  );

  function openStructureDialog(
    payload: LongBookResourceNodeActionPayload
  ): Promise<void> {
    const bookId = payload.node.longBookId;
    const requestId = beginDialogRequest();
    if (requestId === null) return Promise.resolve();
    return runTracked(async () => {
      const saved =
        state.activeBookId.value === bookId
          ? await session.saveActiveEditorChanges()
          : await session.saveActiveEditorBeforeLeaving(bookId);
      if (!dialogRequestIsCurrent(requestId)) return;
      if (
        !saved &&
        (state.activeBookId.value !== bookId || !state.workspaceIndex.value)
      )
        return;
      state.selectedResourceId.value = payload.node.id;
      resources.showConversation();
      if (state.activeBookId.value !== bookId || !state.workspaceIndex.value) {
        await session.openBook(bookId);
      }
      if (
        dialogRequestIsCurrent(requestId) &&
        state.activeBookId.value === bookId &&
        state.workspaceIndex.value
      ) {
        state.structureAgentsMdPending.value = true;
        state.structureAgentsMd.value = null;
        contextTruncated = false;
        state.structureDialogOpen.value = true;
        await loadLongAgentsMd(bookId, requestId);
      }
    });
  }

  function openRemovalDialog(
    action: "unregister" | "delete",
    bookId: string,
    title: string
  ): void {
    const requestId = beginDialogRequest();
    if (requestId === null) return;
    state.bookRemovalTarget.value = markDialogTarget(
      { action, bookId, title },
      requestId
    );
  }

  function closeLongBookRemovalDialog(): void {
    if (disposed) return;
    cancelDialogRequests();
    state.bookRemovalTarget.value = null;
  }

  async function compensateQuarantine(bookId: string): Promise<void> {
    try {
      await workflow.reactivateBook(bookId);
    } catch (error: unknown) {
      if (!disposed) {
        uiMessage.error(
          formatError(
            error,
            t("longBookLifecycleCoordinator.failedToRestoreNovelRuntimeState")
          )
        );
      }
    }
  }

  function confirmLongBookRemoval(): Promise<void> {
    const api = options.api();
    const target = state.bookRemovalTarget.value;
    if (!api || !target) return Promise.resolve();
    const lease = acquirePendingLease("book-action");
    if (!lease) return Promise.resolve();
    const requestId = requestForTarget(target);
    return runWithLease(lease, async () => {
      let quarantined = false;
      let durablyRemoved = false;
      try {
        if (
          state.activeBookId.value === target.bookId &&
          !(await session.saveActiveEditorBeforeLeaving())
        ) {
          return;
        }
        if (
          !leaseIsCurrent(lease) ||
          !targetIsCurrent(state.bookRemovalTarget, target, requestId)
        ) {
          return;
        }
        await workflow.stopBookAgentRuns(target.bookId);
        if (
          !leaseIsCurrent(lease) ||
          !targetIsCurrent(state.bookRemovalTarget, target, requestId)
        ) {
          return;
        }
        quarantined = true;
        await workflow.quarantineBook(target.bookId);
        if (
          !leaseIsCurrent(lease) ||
          !targetIsCurrent(state.bookRemovalTarget, target, requestId)
        ) {
          await compensateQuarantine(target.bookId);
          quarantined = false;
          return;
        }
        const result =
          target.action === "delete"
            ? await api.delete({ bookId: target.bookId })
            : await api.unregister({ bookId: target.bookId });
        if (!result.removed) {
          await compensateQuarantine(target.bookId);
          quarantined = false;
          if (!leaseIsCurrent(lease)) return;
          if (targetIsCurrent(state.bookRemovalTarget, target, requestId)) {
            state.bookRemovalTarget.value = null;
            uiMessage.warning(
              t(
                "longBookLifecycleCoordinator.thisNovelIsNoLongerInTheCurrentWorkspace"
              )
            );
          }
          await catalog.loadBookList({ force: true });
          return;
        }
        durablyRemoved = true;
        quarantined = false;
        const cleanupError = await disposeLongBookRemovalRuntime({
          bookId: target.bookId,
          action: target.action,
          workflow,
          conversations
        });
        if (!leaseIsCurrent(lease)) return;
        state.longBooks.value = state.longBooks.value.filter(
          ({ id }) => id !== target.bookId
        );
        await session.clearActiveBook(target.bookId);
        if (!leaseIsCurrent(lease)) return;
        const targetCurrent = targetIsCurrent(
          state.bookRemovalTarget,
          target,
          requestId
        );
        if (targetCurrent) state.bookRemovalTarget.value = null;
        await catalog.loadBookList({ force: true });
        if (
          leaseIsCurrent(lease) &&
          targetCurrent &&
          dialogRequestIsCurrent(requestId)
        ) {
          if (cleanupError) {
            uiMessage.error(
              formatError(
                cleanupError,
                t(
                  "longBookLifecycleCoordinator.novelRemovedButFailedToCleanUpLocalRuntime"
                )
              )
            );
          } else {
            uiMessage.success(
              target.action === "delete"
                ? t("longBookLifecycleCoordinator.permanentlyDeletedNovel", {
                    title: target.title
                  })
                : t(
                    "longBookLifecycleCoordinator.removedFromTheWorkspaceFilesRemainOnDisk",
                    { title: target.title }
                  )
            );
          }
        }
      } catch (error: unknown) {
        if (quarantined && !durablyRemoved) {
          await compensateQuarantine(target.bookId);
        }
        if (leaseIsCurrent(lease) && dialogRequestIsCurrent(requestId)) {
          uiMessage.error(
            formatError(
              error,
              t("longBookLifecycleCoordinator.failedToProcessNovelProject")
            )
          );
        }
      }
    });
  }

  const resolveConflicts = useLongConflictResolution({
    ...options,
    isDisposed: () => disposed,
    runTracked
  });

  function handleLongBookAction(
    payload: LongBookResourceNodeActionPayload
  ): Promise<void> {
    if (disposed) return Promise.resolve();
    if (!options.api()) {
      uiMessage.warning(
        t(
          "longBookLifecycleCoordinator.theBrowserPreviewCannotManageLocalNovelsUseThe"
        )
      );
      return Promise.resolve();
    }
    const { longBookId: bookId } = payload.node;
    switch (payload.action) {
      case "resolve-conflicts":
        return resolveConflicts(payload.node.longBookId);
      case "duplicate":
        return duplicateLongBook(payload);
      case "sync-legacy":
        return chooseLegacySyncSource(payload);
      case "export":
        openExportDialog(bookId, payload.node.label);
        return Promise.resolve();
      case "rename":
        openRenameDialog(bookId, payload.node.label);
        return Promise.resolve();
      case "manage-structure":
        return openStructureDialog(payload);
      case "bind":
        return openBindingsDialog(payload);
      case "unregister":
      case "delete":
        openRemovalDialog(payload.action, bookId, payload.node.label);
        return Promise.resolve();
    }
  }

  async function saveLongAgentsMd(
    content: string,
    completion: LongStructureMutationCompletion
  ): Promise<void> {
    const bookId = state.activeBookId.value;
    const api = options.api();
    if (!bookId || !api) {
      const message = t(
        "longBookLifecycleCoordinator.theCurrentNovelStructureIsNotReady"
      );
      uiMessage.warning(message);
      completion.fail(message);
      return;
    }
    try {
      const expectedRevision =
        contextTruncated &&
        state.structureAgentsMd.value !== null &&
        completion.expectedRevision ===
          createShortWorkspaceContentRevision(state.structureAgentsMd.value)
          ? undefined
          : completion.expectedRevision;
      await api.writeAgentsMd({
        bookId,
        content,
        ...(expectedRevision === undefined ? {} : { expectedRevision })
      });
      state.structureAgentsMd.value = content;
      contextTruncated = false;
      completion.succeed();
    } catch (error: unknown) {
      const message = formatError(
        error,
        t(
          "longBookLifecycleCoordinator.failedToSaveNovelContextPleaseTryAgainShortly"
        )
      );
      uiMessage.error(message);
      completion.fail(message);
      if (
        getErrorCode(error) === "long.document_conflict" &&
        state.activeBookId.value === bookId &&
        state.structureDialogOpen.value
      ) {
        await loadLongAgentsMd(bookId, dialogRequestEpoch);
      }
    }
  }

  async function drain(): Promise<void> {
    while (inFlightOperations.size > 0) {
      await Promise.allSettled([...inFlightOperations]);
    }
  }

  async function dispose(): Promise<void> {
    if (disposePromise) return disposePromise;
    if (disposed) return;
    disposed = true;
    unsubscribeExternalChange();
    unsubscribeContextUpdated();
    cancelDialogRequests();
    if (bookBindingsTarget.value === bindingsTarget)
      bookBindingsTarget.value = null;
    bindingsTarget = null;
    disposePromise = (async () => {
      await drain();
      // Normally runWithLease releases these. This fallback releases only leases
      // acquired by this coordinator and therefore cannot clear foreign pending.
      for (const lease of [...ownedPendingLeases.values()]) {
        releasePendingLease(lease);
      }
    })();
    await disposePromise;
  }

  return {
    activateLongBookWorkspace,
    createLongBook,
    openExistingLongBook,
    chooseContinuationImportSource,
    importPortableLongBook,
    confirmContinuationImport,
    closeContinuationImportDialog,
    handleLongBookAction,
    closeLegacySyncDialog,
    confirmLegacySync,
    closeLongExportDialog,
    exportLongBookManuscript,
    closeLongBookRenameDialog,
    renameLongBook,
    closeLongBookRemovalDialog,
    confirmLongBookRemoval,
    saveLongAgentsMd,
    drain,
    dispose
  };
}

export type LongBookLifecycleCoordinator = ReturnType<
  typeof useLongBookLifecycleCoordinator
>;
