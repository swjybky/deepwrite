import { wm } from "../i18n/weMedia";
import {
  acquireBookLifecycleLease,
  type BookLifecyclePendingLease
} from "./book-lifecycle-operations";
import {
  bookBindingsTarget,
  type BookBindingsTarget
} from "../stores/bookBindingsDialog";
import { formatError } from "../i18n/errors";
import { createScopedTranslator } from "../i18n";
import { createShortBookCreator } from "./short-book-creation";
import {
  type BodyTextFormat,
  type Book,
  type CreateAcademicBookInput,
  type CreateScriptBookInput,
  type CreateShortBookInput,
  type DeepWriteApi,
  type LinkedMaterialIdsByKind,
  type LinkedSkillIdsByKind,
  type ShortManuscriptExportFormat
} from "@deepwrite/contracts/renderer";
import type { Ref, ShallowRef } from "vue";
import type {
  BookResourceDialogMode,
  DraftFileKind,
  EditorDraftState,
  ResourceTreeNode,
  WorkspaceDocument
} from "../types/workspace";
import type { ShortManuscriptExportTarget } from "../utils/shortManuscriptExport";
import { executeShortManuscriptExport } from "./short-manuscript-export-transaction";
import { disposeShortBookRemovalRuntime } from "./book-removal-runtime";
import type { BookAgentTeamChoice } from "../components/WorkspaceDialogLayer.types";
import { openAcademicFrameworkDialog } from "../stores/academicWorkspaceDialog";

const t = createScopedTranslator("workspace");

type MaybePromise<Value> = Value | Promise<Value>;
type PendingLane = "catalog" | "manuscript-export";

export type CreateShortOrScriptBookInput = BookAgentTeamChoice &
  (
    | ({
        workspaceType: "wemedia";
        templateId?: string;
      } & import("@deepwrite/contracts").CreateWeMediaBookInput)
    | ({ workspaceType: "short"; templateId?: string } & CreateShortBookInput)
    | ({ workspaceType: "script"; templateId?: string } & CreateScriptBookInput)
    | ({
        workspaceType: "academic";
        templateId?: string;
      } & CreateAcademicBookInput)
  );

export type ShortBookBindingsUpdate =
  | {
      bookId: string;
      domain: "skill";
      linksByKind: LinkedSkillIdsByKind;
    }
  | {
      bookId: string;
      domain: "material";
      linksByKind: LinkedMaterialIdsByKind;
    };

/**
 * Immutable, request-scoped book identity captured when a dialog action opens.
 * `node` deliberately contains only the root metadata needed by dialogs and
 * commands; `resourceIds` retains the complete tree identity for cleanup.
 */
export interface ShortBookLifecycleTarget {
  readonly requestId: number;
  readonly bookId: string;
  readonly label: string;
  readonly workspaceType: "short" | "script" | "academic" | "wemedia";
  readonly projectRevision: number | undefined;
  readonly unavailable: boolean;
  readonly node: Readonly<ResourceTreeNode>;
  readonly resourceIds: readonly string[];
}

export interface ShortBookLifecycleNotifications {
  error(message: string): void;
  info(message: string): void;
  success(message: string): void;
  warning(message: string): void;
}

export interface ShortBookLifecycleState {
  dialogIntent: Readonly<Ref<number>>;
  bookDialogMode: Ref<BookResourceDialogMode | null>;
  activeBook: ShallowRef<ShortBookLifecycleTarget | null>;
  exportBookTarget: ShallowRef<ShortBookLifecycleTarget | null>;
  manuscriptExportPending: Ref<boolean>;
  catalogMutationPending: Ref<boolean>;
  createBookDialogOpen: Ref<boolean>;
  documents: ShallowRef<WorkspaceDocument[]>;
  drafts: ShallowRef<Record<string, EditorDraftState>>;
  selectedResourceId: Ref<string>;
  activeCreationResourceId: Ref<string>;
  selectedExpertSectionIds: Ref<Record<string, string>>;
  selectedDraftFileKinds: Ref<Record<string, DraftFileKind>>;
}

export interface ShortBookLifecycleCatalogPort {
  api(): DeepWriteApi["catalog"] | undefined;
  book(bookId: string): Book | undefined;
  refresh(): Promise<boolean>;
  refreshWorkspaceDirectory(): Promise<void>;
  isConflict(error: unknown): boolean;
}

export interface ShortBookLifecyclePreparationPort {
  prepareBookMutation(bookId: string): Promise<boolean>;
}

export interface ShortBookLifecycleStructurePort {
  duplicateBook(book: ResourceTreeNode): Promise<void>;
  openStructure(bookId: string): Promise<boolean>;
}

export interface ShortBookLifecycleConversationPort {
  stopBookRuns(bookId: string): Promise<void>;
  disposeBook(
    bookId: string,
    options: { clearPersistence: boolean }
  ): MaybePromise<void>;
  removeRunPreferences(scope: string): MaybePromise<void>;
}

export interface ShortBookLifecycleResourcePort {
  selectPreferredBook(bookId: string): Promise<boolean>;
  settleUi(): Promise<void>;
  fallbackCreationResourceId(excludedBookId: string): string;
}

export interface ShortBookLifecycleLegacyPort {
  hasBook(target: ShortBookLifecycleTarget): boolean;
  rename(target: ShortBookLifecycleTarget, label: string): MaybePromise<void>;
  updateBindings(
    target: ShortBookLifecycleTarget,
    payload: ShortBookBindingsUpdate
  ): MaybePromise<void>;
  remove(target: ShortBookLifecycleTarget): MaybePromise<void>;
}

export interface ShortBookLifecycleManuscriptPort {
  api(): DeepWriteApi["manuscript"] | undefined;
  ensureDocumentsLoaded(
    documents: readonly WorkspaceDocument[]
  ): Promise<boolean>;
  shortBodyTextFormat?(): BodyTextFormat;
}

export interface ShortBookLifecycleClipboardPort {
  writeText(text: string): Promise<void>;
}

export interface ShortBookLifecycleCoordinatorOptions {
  state: ShortBookLifecycleState;
  catalog: ShortBookLifecycleCatalogPort;
  preparation: ShortBookLifecyclePreparationPort;
  structure: ShortBookLifecycleStructurePort;
  conversations: ShortBookLifecycleConversationPort;
  resources: ShortBookLifecycleResourcePort;
  legacy: ShortBookLifecycleLegacyPort;
  manuscript: ShortBookLifecycleManuscriptPort;
  clipboard: ShortBookLifecycleClipboardPort;
  notifications: ShortBookLifecycleNotifications;
}

type PendingLease = BookLifecyclePendingLease<PendingLane>;

interface RemovalAnchors {
  readonly selectedResourceId: string;
  readonly selectedBelongedToBook: boolean;
  readonly activeCreationResourceId: string;
  readonly activeCreationBelongedToBook: boolean;
}

const MANUSCRIPT_EXPORT_FORMAT_LABELS: Record<
  ShortManuscriptExportFormat,
  string
> = {
  docx: "DOCX",
  txt: "TXT",
  epub: "EPUB",
  md: "Markdown"
};

/** Owns whole-book short/script transactions and their durable cleanup. */
export function useShortBookLifecycleCoordinator(
  options: ShortBookLifecycleCoordinatorOptions
) {
  const {
    catalog,
    clipboard,
    conversations,
    legacy,
    manuscript,
    notifications,
    preparation,
    resources,
    state,
    structure
  } = options;

  let disposed = false;
  let disposePromise: Promise<void> | null = null;
  let pendingRequestClock = 0;
  const ownedPendingLeases = new Map<PendingLane, PendingLease>();
  const inFlightOperations = new Set<Promise<unknown>>();
  const durablyRemovedBookIds = new Set<string>();

  function pendingRef(lane: PendingLane): Ref<boolean> {
    return lane === "catalog"
      ? state.catalogMutationPending
      : state.manuscriptExportPending;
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

  function leaseIsOwned(lease: PendingLease): boolean {
    return ownedPendingLeases.get(lease.lane) === lease;
  }

  function leaseCanPublish(lease: PendingLease): boolean {
    return !disposed && leaseIsOwned(lease);
  }

  function releasePendingLease(lease: PendingLease): void {
    if (!leaseIsOwned(lease)) return;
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

  function dialogIntentIsCurrent(requestId: number): boolean {
    return !disposed && state.dialogIntent.value === requestId;
  }

  function activeTargetIsCurrent(
    target: ShortBookLifecycleTarget,
    expectedModes?: readonly BookResourceDialogMode[]
  ): boolean {
    return (
      dialogIntentIsCurrent(target.requestId) &&
      state.activeBook.value === target &&
      (!expectedModes ||
        Boolean(
          state.bookDialogMode.value &&
          expectedModes.includes(state.bookDialogMode.value)
        ))
    );
  }

  function exportTargetIsCurrent(target: ShortBookLifecycleTarget): boolean {
    return (
      dialogIntentIsCurrent(target.requestId) &&
      state.exportBookTarget.value === target
    );
  }

  function closeActiveTarget(target: ShortBookLifecycleTarget): void {
    if (!activeTargetIsCurrent(target)) return;
    state.bookDialogMode.value = null;
    state.activeBook.value = null;
  }

  function closeExportTarget(target: ShortBookLifecycleTarget): void {
    if (!exportTargetIsCurrent(target)) return;
    state.exportBookTarget.value = null;
  }

  function workspaceTypeLabel(target: ShortBookLifecycleTarget): string {
    return target.workspaceType === "script"
      ? t("catalogWorkspace.screenplay")
      : t("catalogProjectActions.book");
  }

  function targetResourceIds(target: ShortBookLifecycleTarget): Set<string> {
    const ids = new Set(target.resourceIds);
    for (const document of state.documents.value) {
      if (document.workspaceId !== target.bookId) continue;
      ids.add(document.id);
      if (document.draftDirectoryId) ids.add(document.draftDirectoryId);
      if (document.stageId === "draft" && !document.expertSectionId) {
        ids.add(document.id);
      }
    }
    return ids;
  }

  function resourceBelongsToTarget(
    resourceId: string,
    target: ShortBookLifecycleTarget,
    scopedResourceIds: ReadonlySet<string>
  ): boolean {
    if (!resourceId) return false;
    if (scopedResourceIds.has(resourceId)) return true;
    return state.documents.value.some(
      (document) =>
        document.workspaceId === target.bookId && document.id === resourceId
    );
  }

  function removalAnchors(
    target: ShortBookLifecycleTarget,
    scopedResourceIds: ReadonlySet<string>
  ): RemovalAnchors {
    const selectedResourceId = state.selectedResourceId.value;
    const activeCreationResourceId = state.activeCreationResourceId.value;
    return {
      selectedResourceId,
      selectedBelongedToBook: resourceBelongsToTarget(
        selectedResourceId,
        target,
        scopedResourceIds
      ),
      activeCreationResourceId,
      activeCreationBelongedToBook: resourceBelongsToTarget(
        activeCreationResourceId,
        target,
        scopedResourceIds
      )
    };
  }

  function filterRecord<Value>(
    record: Readonly<Record<string, Value>>,
    removedIds: ReadonlySet<string>
  ): Record<string, Value> {
    return Object.fromEntries(
      Object.entries(record).filter(([id]) => !removedIds.has(id))
    );
  }

  function clearRemovedBookEditorState(
    scopedResourceIds: ReadonlySet<string>
  ): void {
    state.drafts.value = filterRecord(state.drafts.value, scopedResourceIds);
    state.selectedExpertSectionIds.value = filterRecord(
      state.selectedExpertSectionIds.value,
      scopedResourceIds
    );
    state.selectedDraftFileKinds.value = filterRecord(
      state.selectedDraftFileKinds.value,
      scopedResourceIds
    );
  }

  function compensateRemovedBookSelection(
    target: ShortBookLifecycleTarget,
    anchors: RemovalAnchors
  ): void {
    const fallback = resources.fallbackCreationResourceId(target.bookId);
    if (
      anchors.selectedBelongedToBook &&
      state.selectedResourceId.value === anchors.selectedResourceId
    ) {
      state.selectedResourceId.value = fallback;
    }
    if (
      anchors.activeCreationBelongedToBook &&
      state.activeCreationResourceId.value === anchors.activeCreationResourceId
    ) {
      state.activeCreationResourceId.value = fallback;
    }
  }

  function requireVersionedCatalogTarget(
    target: ShortBookLifecycleTarget,
    operationLabel: string
  ): Book | null {
    const book = catalog.book(target.bookId);
    if (!book) return null;
    if (
      target.projectRevision === undefined ||
      book.projectRevision === undefined
    ) {
      notifications.error(
        t(
          "shortBookLifecycleCoordinator.theCurrentHasNoVersionIdentifierCannotSafelyPerform",
          { value: workspaceTypeLabel(target), operationLabel: operationLabel }
        )
      );
      return null;
    }
    if (book.projectRevision !== target.projectRevision) {
      notifications.warning(
        t(
          "shortBookLifecycleCoordinator.theConfigurationWasUpdatedElsewhereReopenTheDialogBefore",
          { value: workspaceTypeLabel(target), operationLabel: operationLabel }
        )
      );
      closeActiveTarget(target);
      return null;
    }
    return book;
  }

  async function prepareTargetMutation(
    target: ShortBookLifecycleTarget,
    lease: PendingLease,
    expectedModes: readonly BookResourceDialogMode[]
  ): Promise<boolean> {
    const prepared = await preparation.prepareBookMutation(target.bookId);
    return (
      prepared &&
      leaseCanPublish(lease) &&
      activeTargetIsCurrent(target, expectedModes)
    );
  }

  async function refreshAfterDurableMutation(): Promise<boolean> {
    try {
      return await catalog.refresh();
    } catch {
      return false;
    }
  }

  function duplicateBook(target: ShortBookLifecycleTarget): Promise<void> {
    if (
      disposed ||
      !dialogIntentIsCurrent(target.requestId) ||
      target.unavailable
    ) {
      return Promise.resolve();
    }
    // The structure coordinator owns the catalog lease and performs the shared
    // prepareBookMutation preflight. Do not acquire the same shared flag here.
    return runTracked(async () => {
      if (!dialogIntentIsCurrent(target.requestId)) return;
      await structure.duplicateBook(target.node as ResourceTreeNode);
    });
  }

  function manageStructure(target: ShortBookLifecycleTarget): Promise<void> {
    if (
      disposed ||
      !dialogIntentIsCurrent(target.requestId) ||
      target.unavailable
    ) {
      return Promise.resolve();
    }
    if (target.workspaceType === "academic") {
      openAcademicFrameworkDialog(target.bookId, "stages");
      if (state.activeBook.value === target) {
        state.activeBook.value = null;
        state.bookDialogMode.value = null;
      }
      return Promise.resolve();
    }
    return runTracked(async () => {
      const opened = await structure.openStructure(target.bookId);
      if (!opened || !dialogIntentIsCurrent(target.requestId)) return;
      if (state.activeBook.value === target) {
        state.activeBook.value = null;
        state.bookDialogMode.value = null;
      }
    });
  }

  const createBook = createShortBookCreator({
    catalog,
    state,
    resources,
    notifications,
    acquirePendingLease,
    runWithLease,
    leaseIsOwned,
    leaseCanPublish,
    refreshAfterDurableMutation
  });

  function renameBook(payload: {
    bookId: string;
    label: string;
  }): Promise<void> {
    const target = state.activeBook.value;
    if (
      !target ||
      target.bookId !== payload.bookId ||
      !activeTargetIsCurrent(target, ["rename"]) ||
      target.unavailable
    ) {
      return Promise.resolve();
    }
    const api = catalog.api();
    const catalogBook = catalog.book(target.bookId);
    if (!catalogBook && !legacy.hasBook(target)) {
      closeActiveTarget(target);
      notifications.warning(
        t("shortBookLifecycleCoordinator.couldNotFindTheBookToEdit")
      );
      return Promise.resolve();
    }
    if (catalogBook && !api) return Promise.resolve();
    if (
      catalogBook &&
      !requireVersionedCatalogTarget(
        target,
        t("shortBookLifecycleCoordinator.rename")
      )
    ) {
      return Promise.resolve();
    }
    const lease = acquirePendingLease("catalog");
    if (!lease) return Promise.resolve();
    const label = payload.label.trim().slice(0, 80);
    return runWithLease(lease, async () => {
      try {
        if (!(await prepareTargetMutation(target, lease, ["rename"]))) return;
        if (!catalogBook) {
          await legacy.rename(target, label);
          if (!leaseIsOwned(lease)) return;
          if (activeTargetIsCurrent(target, ["rename"])) {
            closeActiveTarget(target);
            notifications.success(
              t("shortBookLifecycleCoordinator.renamedTo", {
                label: target.label,
                label2: label
              })
            );
          }
          return;
        }
        const authoritativeBook = catalog.book(target.bookId);
        if (authoritativeBook?.projectRevision === undefined) {
          if (leaseCanPublish(lease)) {
            notifications.error(
              t(
                "shortBookLifecycleCoordinator.theCurrentBookHasNoVersionIdentifierItCannot"
              )
            );
          }
          return;
        }
        const updated = await api!.updateBook({
          bookId: target.bookId,
          baseProjectRevision: authoritativeBook.projectRevision,
          title: label
        });
        if (!leaseIsOwned(lease)) return;
        const refreshed = await refreshAfterDurableMutation();
        if (!leaseIsOwned(lease)) return;
        const targetCurrent = activeTargetIsCurrent(target, ["rename"]);
        if (targetCurrent) closeActiveTarget(target);
        if (!leaseCanPublish(lease) || !targetCurrent) return;
        if (!refreshed) {
          notifications.warning(
            t(
              "shortBookLifecycleCoordinator.renamedToButTheProjectListCouldNotBe",
              { label: target.label, title: updated.title }
            )
          );
        } else {
          notifications.success(
            t("shortBookLifecycleCoordinator.renamedTo2", {
              label: target.label,
              title: updated.title
            })
          );
        }
      } catch (error: unknown) {
        if (
          !leaseCanPublish(lease) ||
          !activeTargetIsCurrent(target, ["rename"])
        ) {
          return;
        }
        if (catalog.isConflict(error)) {
          await refreshAfterDurableMutation();
          if (
            !leaseCanPublish(lease) ||
            !activeTargetIsCurrent(target, ["rename"])
          ) {
            return;
          }
          closeActiveTarget(target);
          notifications.warning(
            t(
              "shortBookLifecycleCoordinator.theBookConfigurationWasUpdatedElsewhereAndHasBeen"
            )
          );
        } else {
          notifications.error(
            formatError(
              error,
              t("shortBookLifecycleCoordinator.couldNotRenameTheBook")
            )
          );
        }
      }
    });
  }

  let bindingsTarget: BookBindingsTarget | null = null;

  function openBookBindings(target: ShortBookLifecycleTarget): void {
    if (!activeTargetIsCurrent(target, ["bind"]) || target.unavailable) return;
    const catalogBook = catalog.book(target.bookId);
    if (!catalogBook && !legacy.hasBook(target)) {
      closeActiveTarget(target);
      notifications.warning(
        t(
          "shortBookLifecycleCoordinator.couldNotFindTheBookWhoseLibraryLinksShould"
        )
      );
      return;
    }
    let revision = target.projectRevision;
    const linksRevision = (book: Book, domain: "material" | "skill") =>
      JSON.stringify({
        whole:
          book.bookType === "academic"
            ? domain === "material"
              ? book.linkedMaterialIds
              : book.linkedSkillIds
            : domain === "material"
              ? book.linkedMaterialIdsByKind
              : book.linkedSkillIdsByKind,
        entries:
          domain === "material"
            ? (book.linkedMaterialEntries ?? null)
            : (book.linkedSkillEntries ?? null)
      });
    const baseline = catalogBook
      ? {
          material: linksRevision(catalogBook, "material"),
          skill: linksRevision(catalogBook, "skill")
        }
      : undefined;
    const binding: BookBindingsTarget = {
      bookId: target.bookId,
      title: target.label,
      workspaceType: target.workspaceType,
      initialSkills: target.node.boundSkillLibraryIdsByKind,
      initialMaterials: target.node.boundMaterialLibraryIdsByKind,
      initialSkillIds: target.node.boundSkillLibraryIdsByKind
        ? undefined
        : target.node.boundSkillLibraryIds,
      initialMaterialIds: target.node.boundMaterialLibraryIdsByKind
        ? undefined
        : target.node.boundMaterialLibraryIds,
      initialSkillEntries: catalogBook?.linkedSkillEntries,
      initialMaterialEntries: catalogBook?.linkedMaterialEntries,
      close() {
        closeActiveTarget(target);
        if (bindingsTarget === binding) bindingsTarget = null;
      },
      async saveLibrary(payload) {
        if (!activeTargetIsCurrent(target, ["bind"])) return false;
        const api = catalog.api();
        if (catalogBook) {
          if (!api || revision === undefined) return false;
          if (catalog.book(target.bookId)?.projectRevision !== revision) {
            throw new Error(
              t(
                "shortBookLifecycleCoordinator.theBookSLibraryLinksWereUpdatedElsewhereAnd"
              )
            );
          }
        }
        const lease = acquirePendingLease("catalog");
        if (!lease) return false;
        return runWithLease(lease, async () => {
          if (!(await prepareTargetMutation(target, lease, ["bind"])))
            return false;
          if (!catalogBook) {
            await legacy.updateBindings(target, {
              ...payload,
              bookId: target.bookId
            });
            return true;
          }
          const authoritativeBook = catalog.book(target.bookId);
          if (authoritativeBook?.projectRevision === undefined) return false;
          if (
            baseline &&
            linksRevision(authoritativeBook, payload.domain) !==
              baseline[payload.domain]
          ) {
            throw new Error(
              t(
                "shortBookLifecycleCoordinator.theBookSLibraryLinksWereUpdatedElsewhereAnd"
              )
            );
          }
          try {
            const hadEntries = Boolean(
              payload.domain === "skill"
                ? authoritativeBook.linkedSkillEntries
                : authoritativeBook.linkedMaterialEntries
            );
            const entryPatch =
              payload.entries !== undefined
                ? payload.domain === "skill"
                  ? { linkedSkillEntries: payload.entries }
                  : { linkedMaterialEntries: payload.entries }
                : hadEntries
                  ? payload.domain === "skill"
                    ? { linkedSkillEntries: {} }
                    : { linkedMaterialEntries: {} }
                  : {};
            const updated = await api!.updateBook({
              bookId: target.bookId,
              baseProjectRevision: authoritativeBook.projectRevision,
              ...(authoritativeBook.bookType === "academic"
                ? payload.domain === "skill"
                  ? { linkedSkillIds: payload.ids }
                  : { linkedMaterialIds: payload.ids }
                : payload.domain === "skill"
                  ? { linkedSkillIdsByKind: payload.linksByKind }
                  : { linkedMaterialIdsByKind: payload.linksByKind }),
              ...entryPatch
            });
            revision = updated.projectRevision;
            if (baseline)
              baseline[payload.domain] = linksRevision(updated, payload.domain);
          } catch (error: unknown) {
            if (catalog.isConflict(error)) await refreshAfterDurableMutation();
            throw error;
          }
          await refreshAfterDurableMutation();
          return true;
        });
      }
    };
    bindingsTarget = binding;
    bookBindingsTarget.value = binding;
  }

  function removeOrDeleteBook(
    bookId: string,
    action: "remove" | "delete"
  ): Promise<void> {
    const target = state.activeBook.value;
    if (
      !target ||
      target.bookId !== bookId ||
      !activeTargetIsCurrent(target, [action])
    ) {
      return Promise.resolve();
    }
    if (durablyRemovedBookIds.has(bookId)) {
      closeActiveTarget(target);
      notifications.info(
        t(
          "shortBookLifecycleCoordinator.thisBookHasAlreadyBeenRemovedFromTheCurrent"
        )
      );
      return Promise.resolve();
    }
    const api = catalog.api();
    const catalogBook = catalog.book(bookId);
    const legacyTarget =
      !catalogBook && !target.unavailable && legacy.hasBook(target);
    if (action === "delete" && (target.unavailable || legacyTarget)) {
      notifications.error(
        t(
          "shortBookLifecycleCoordinator.thisBookHasNoLocalProjectFolderToDelete"
        )
      );
      return Promise.resolve();
    }
    if (!catalogBook && !target.unavailable && !legacyTarget) {
      closeActiveTarget(target);
      notifications.warning(
        t("shortBookLifecycleCoordinator.couldNotFindTheRequestedBook")
      );
      return Promise.resolve();
    }
    if (!legacyTarget && !api) return Promise.resolve();

    const lease = acquirePendingLease("catalog");
    if (!lease) return Promise.resolve();
    const scopedResourceIds = targetResourceIds(target);
    const anchors = removalAnchors(target, scopedResourceIds);
    return runWithLease(lease, async () => {
      let durableSuccess = false;
      try {
        if (!(await prepareTargetMutation(target, lease, [action]))) return;
        await conversations.stopBookRuns(bookId);
        if (
          !leaseCanPublish(lease) ||
          !activeTargetIsCurrent(target, [action])
        ) {
          return;
        }

        if (legacyTarget) {
          await legacy.remove(target);
          if (!leaseIsOwned(lease)) return;
          durableSuccess = true;
        } else {
          let changed: boolean;
          if (action === "delete") {
            const result = await api!.deleteProject({
              domain: "book",
              projectId: bookId
            });
            changed = result.deleted;
          } else {
            const result = await api!.unregisterProject({
              domain: "book",
              projectId: bookId
            });
            changed = result.unregistered;
          }
          if (!leaseIsOwned(lease)) return;
          if (!changed) {
            if (
              leaseCanPublish(lease) &&
              activeTargetIsCurrent(target, [action])
            ) {
              closeActiveTarget(target);
              notifications.warning(
                t("shortBookLifecycleCoordinator.couldNotFindTheTo", {
                  value:
                    action === "delete"
                      ? t("longImpactConfirmation.delete")
                      : t("shortBookLifecycleCoordinator.remove"),
                  value2: workspaceTypeLabel(target)
                })
              );
            }
            await refreshAfterDurableMutation();
            return;
          }
          durableSuccess = true;
        }

        durablyRemovedBookIds.add(bookId);
        const cleanupError = await disposeShortBookRemovalRuntime({
          bookId: target.bookId,
          action,
          conversations,
          clearEditorState: () => clearRemovedBookEditorState(scopedResourceIds)
        });
        if (!leaseIsOwned(lease)) return;
        const refreshed = legacyTarget
          ? true
          : await refreshAfterDurableMutation();
        if (!leaseIsOwned(lease)) return;
        compensateRemovedBookSelection(target, anchors);

        const targetCurrent = activeTargetIsCurrent(target, [action]);
        if (targetCurrent) closeActiveTarget(target);
        if (!leaseCanPublish(lease) || !targetCurrent) return;
        if (cleanupError) {
          notifications.error(
            formatError(
              cleanupError,
              t(
                "shortBookLifecycleCoordinator.theWasRemovedButItsLocalRuntimeStateCould",
                { value: workspaceTypeLabel(target) }
              )
            )
          );
        } else if (!refreshed) {
          notifications.warning(
            t(
              "shortBookLifecycleCoordinator.butTheProjectListCouldNotBeRefreshedAn",
              {
                value:
                  action === "delete"
                    ? t("shortBookLifecycleCoordinator.deleted")
                    : t("shortBookLifecycleCoordinator.removed"),
                label: target.label
              }
            )
          );
        } else {
          notifications.success(
            action === "delete"
              ? t(
                  "catalogLibraryTransactionsCoordinator.deletedAndItsLocalFolder",
                  { label: target.label }
                )
              : t("shortBookLifecycleCoordinator.removed2", {
                  label: target.label
                })
          );
        }
      } catch (error: unknown) {
        // Once the API reports success, cleanup above must be allowed to finish.
        // Errors before that point never discard local drafts or controllers.
        if (
          !durableSuccess &&
          leaseCanPublish(lease) &&
          activeTargetIsCurrent(target, [action])
        ) {
          notifications.error(
            formatError(
              error,
              t("shortBookLifecycleCoordinator.couldNot", {
                value:
                  action === "delete"
                    ? t("longImpactConfirmation.delete")
                    : t("shortBookLifecycleCoordinator.remove"),
                value2: workspaceTypeLabel(target)
              })
            )
          );
        } else if (
          durableSuccess &&
          leaseCanPublish(lease) &&
          activeTargetIsCurrent(target, [action])
        ) {
          closeActiveTarget(target);
          notifications.warning(
            t(
              "shortBookLifecycleCoordinator.theOperationCompletedButTheLocalStateCouldNot",
              {
                value:
                  action === "delete"
                    ? t("longImpactConfirmation.delete")
                    : t("shortBookLifecycleCoordinator.remove")
              }
            )
          );
        }
      }
    });
  }

  function removeBook(bookId: string): Promise<void> {
    return removeOrDeleteBook(bookId, "remove");
  }

  function deleteBook(bookId: string): Promise<void> {
    return removeOrDeleteBook(bookId, "delete");
  }

  function exportBookManuscript(
    targetOutput: ShortManuscriptExportTarget
  ): Promise<void> {
    const target = state.exportBookTarget.value;
    if (!target || target.unavailable || !exportTargetIsCurrent(target)) {
      return Promise.resolve();
    }
    const lease = acquirePendingLease("manuscript-export");
    if (!lease) return Promise.resolve();
    return runWithLease(lease, async () => {
      try {
        const book = catalog.book(target.bookId);
        if (!book) {
          if (leaseCanPublish(lease) && exportTargetIsCurrent(target)) {
            closeExportTarget(target);
            notifications.error(
              t("shortBookLifecycleCoordinator.couldNotFindTheBookToExport")
            );
          }
          return;
        }
        const scopedDocuments = state.documents.value.filter(
          (document) =>
            document.workspaceId === target.bookId &&
            (book.bookType !== "wemedia" ||
              document.catalogDocumentId === "body")
        );
        const loaded = await manuscript.ensureDocumentsLoaded(scopedDocuments);
        if (
          !loaded ||
          !leaseCanPublish(lease) ||
          !exportTargetIsCurrent(target)
        ) {
          return;
        }
        const currentBook = catalog.book(target.bookId);
        if (!currentBook) {
          closeExportTarget(target);
          notifications.error(
            t("shortBookLifecycleCoordinator.couldNotFindTheBookToExport")
          );
          return;
        }
        const bodyTextFormat =
          currentBook.bookType === "short"
            ? manuscript.shortBodyTextFormat?.()
            : undefined;
        const result = await executeShortManuscriptExport({
          target: targetOutput,
          book: currentBook,
          documents: state.documents.value,
          drafts: state.drafts.value,
          ...(bodyTextFormat ? { bodyTextFormat } : {}),
          api: manuscript.api(),
          writeClipboardText: (text) => clipboard.writeText(text)
        });
        if (
          !leaseCanPublish(lease) ||
          !exportTargetIsCurrent(target) ||
          result.status === "cancelled"
        ) {
          return;
        }
        closeExportTarget(target);
        const scope =
          currentBook.bookType === "wemedia"
            ? wm("body")
            : currentBook.bookType === "script"
              ? t("shortBookLifecycleCoordinator.allEpisodes")
              : t(
                  "shortBookLifecycleCoordinator.theIntroductionAndAllSections"
                );
        if (result.status === "saved" && result.missingImages > 0) {
          notifications.warning(
            t("shortBookLifecycleCoordinator.exportedWithMissingImages", {
              count: result.missingImages
            })
          );
          return;
        }
        notifications.success(
          targetOutput === "clipboard"
            ? currentBook.bookType === "wemedia"
              ? wm("copied", { title: currentBook.title })
              : t(
                  "shortBookLifecycleCoordinator.copiedTheManuscriptOfItIsReadyToPaste",
                  { title: currentBook.title, scope: scope }
                )
            : t("shortBookLifecycleCoordinator.exportedAs", {
                title: currentBook.title,
                scope: scope,
                value: MANUSCRIPT_EXPORT_FORMAT_LABELS[targetOutput]
              })
        );
      } catch (error: unknown) {
        if (leaseCanPublish(lease) && exportTargetIsCurrent(target)) {
          notifications.error(
            formatError(
              error,
              targetOutput === "clipboard"
                ? t("shortBookLifecycleCoordinator.couldNotCopyTheManuscript")
                : t("shortBookLifecycleCoordinator.couldNotExportTheManuscript")
            )
          );
        }
      }
    });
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
    if (bookBindingsTarget.value === bindingsTarget)
      bookBindingsTarget.value = null;
    bindingsTarget = null;
    disposePromise = (async () => {
      await drain();
      for (const lease of [...ownedPendingLeases.values()]) {
        releasePendingLease(lease);
      }
    })();
    await disposePromise;
  }

  return {
    createBook,
    duplicateBook,
    manageStructure,
    renameBook,
    openBookBindings,
    removeBook,
    deleteBook,
    exportBookManuscript,
    drain,
    dispose
  };
}

export type ShortBookLifecycleCoordinator = ReturnType<
  typeof useShortBookLifecycleCoordinator
>;
