<script setup lang="ts">
import {
  useWindowSync,
  openWorkspaceChat
} from "./composables/useDetachedWindows";
import { useWorkGraphStore } from "./stores/workGraphStore";
import {
  graphAgentRunningKey,
  graphQuickEntryKey,
  graphRebuildKey,
  graphJumpKey,
  graphTreeKey,
  graphStoreKey,
  resolveWorkGraphQuickTarget,
  type WorkGraphOpenMode
} from "./utils/workGraphView";
import { manualRevisionBookFromNode } from "./utils/manualRevisionBooks";
import { uiStorage } from "./utils/uiStorage";
import { deepwriteApi } from "./api/deepwrite";
import { takeSidebarRead } from "./api/workspaceStartupReads";
import { createDecompositionWorkspaceBridge } from "./composables/decompositionWorkspaceBridge";
import { formatError } from "./i18n/errors";
import { provideManualRevisionUi } from "./composables/manualRevisionUiBridge";
import ManualRevisionHistoryHost from "./components/ManualRevisionHistoryHost.vue";
import { createScopedTranslator } from "./i18n";
import { useWorkspaceWindowMenus } from "./composables/useWorkspaceWindowMenus";
import { useBookAnalysisFeatures } from "./composables/useBookAnalysisFeatures";
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  shallowRef,
  watch
} from "vue";
import { storeToRefs } from "pinia";
import type {
  GeneralPermissionMode,
  ManualRevisionWorkspace
} from "@deepwrite/contracts";
import { createShortWorkspaceContentRevision } from "@deepwrite/contracts";
import { mysteryDocumentExistsInManifest } from "@deepwrite/contracts/renderer";
import type {
  BookTransferAction,
  BookTransferDialogMode
} from "./components/BookTransferDialog.vue";
import { bookBindingsTarget } from "./stores/bookBindingsDialog";
import FloatingDocumentsLayer from "./components/FloatingDocumentsLayer.vue";
import LeftSidebar from "./components/LeftSidebar.vue";
import ToastHost from "./components/ToastHost.vue";
import ConfirmHost from "./components/ConfirmHost.vue";
import { useBookShareImport } from "./composables/useBookShareImport";
import { uiConfirm } from "./ui-confirm";
import WritingWorkspaceModule from "./components/WritingWorkspaceModule.vue";
import { startNativeWorkspaceSystemEvents } from "./events/registerWorkspaceSystemEventRoutes";
import { systemEventCenter } from "./events/systemEventCenter";
import {
  ChatAssistantOverlay,
  ImportBookShareDialog,
  LongWorkspaceModule,
  BookBindingsDialog,
  WorkspaceDialogLayer,
  WorkspaceFeatureModules
} from "./components/lazyAppComponents";
import { useAgentConversation } from "./composables/useAgentConversation";
import { useAppearance } from "./composables/useAppearance";
import { defaultExternalAgentForScope } from "./utils/agentRunPreferences";
import { useCatalogDocumentLoader } from "./composables/useCatalogDocumentLoader";
import { useCatalogDocumentPersistence } from "./composables/useCatalogDocumentPersistence";
import { useCatalogManuscriptFormatting } from "./composables/useCatalogManuscriptFormatting";
import { useCatalogWorkspaceProjectionCoordinator } from "./composables/useCatalogWorkspaceProjectionCoordinator";
import { conversationRuntimeRegistryStorePort } from "./composables/conversationRuntimeRegistryStorePort";
import { useConversationRuntimeRegistryCoordinator } from "./composables/useConversationRuntimeRegistryCoordinator";
import { AGENT_ACTIVITY_CONTEXT_KEY } from "./composables/agentActivityContext";
import { OFFICIAL_MODEL_REFRESH_CONTEXT_KEY } from "./composables/officialModelRefreshContext";
import { OFFICIAL_AGENT_OPEN_SETTINGS_KEY } from "./composables/officialAgentPickerContext";
import { useAgentActivityCoordinator } from "./composables/useAgentActivityCoordinator";
import { useCurrentAgentActivityView } from "./composables/useCurrentAgentActivityView";
import {
  MATERIAL_KIND_ALLOWED_STAGES,
  useCatalogLibraryTransactionsCoordinator
} from "./composables/useCatalogLibraryTransactionsCoordinator";
import { useDraftRecoveryPersistence } from "./composables/useDraftRecoveryPersistence";
import { useEditorAutoSaveCoordinator } from "./composables/useEditorAutoSaveCoordinator";
import {
  FLOATING_DOCUMENTS_PORT,
  useFloatingDocuments
} from "./composables/useFloatingDocuments";
import type {
  FloatingCatalogHostPort,
  FloatingLongHostPort,
  FloatingMysteryHostPort
} from "./composables/useFloatingDocumentSession";
import { useGeneralSettingsCoordinator } from "./composables/useGeneralSettingsCoordinator";
import { sidebarControlKey } from "./composables/sidebarControl";
import { workspacePaneLayoutControlKey } from "./composables/workspacePaneLayoutControl";
import { useWorkspaceLifecycleCoordinator } from "./composables/useWorkspaceLifecycleCoordinator";
import { useLazySubagentAuthoringController } from "./composables/useLazyFeatureControllers";
import { useLazyApprovalNavigationCoordinator } from "./composables/useLazyApprovalNavigationCoordinator";
import { useLazyLongBookLifecycleCoordinator } from "./composables/useLazyLongBookLifecycleCoordinator";
import { useLazyShortBookLifecycleCoordinator } from "./composables/useLazyShortBookLifecycleCoordinator";
import { useLazyProposalCoordinator } from "./composables/useLazyProposalCoordinator";
import { useLongConversationCoordinator } from "./composables/useLongConversationCoordinator";
import { useLongLedgerCommitDeletionCoordinator } from "./composables/useLongLedgerCommitDeletionCoordinator";
import { useLongWorkspacePresentationCoordinator } from "./composables/useLongWorkspacePresentationCoordinator";
import { useLongProposalRuntimeCoordinator } from "./composables/useLongProposalRuntimeCoordinator";
import { useLazyLongStructureTransactionsCoordinator } from "./composables/useLazyLongStructureTransactionsCoordinator";
import {
  useLongWorkspaceSessionCoordinator,
  type LongWorkspaceEditorPort
} from "./composables/useLongWorkspaceSessionCoordinator";
import { useSettingsFeatureCoordinator } from "./composables/useSettingsFeatureCoordinator";
import { useShortConversationCoordinator } from "./composables/useShortConversationCoordinator";
import { useShortWorkspaceStructureCoordinatorWithContext } from "./composables/useShortWorkspaceStructureCoordinatorWithContext";
import { useWorkspaceResourceNavigation } from "./composables/useWorkspaceResourceNavigation";
import { useWorkspaceResourceTreeCoordinator } from "./composables/useWorkspaceResourceTreeCoordinator";
import { useWorkspaceStageNavigator } from "./composables/useWorkspaceStageNavigator";
import { useWorkspaceDialogModuleCoordinator } from "./composables/useWorkspaceDialogModuleCoordinator";
import { useWorkspaceFeatureHostCoordinator } from "./composables/useWorkspaceFeatureHostCoordinator";
import { useMysteryShellBridge } from "./composables/useMysteryShellBridge";
import { useChatAssistant } from "./features/chat-assistant/useChatAssistant";
import { uiMessage } from "./ui-feedback";
import { prepareLibraryProjects } from "./composables/libraryProjectPreparation";
import { useExternalControlBridge } from "./extras/external-control/useExternalControlBridge";
import { EMPTY_WORKSPACE_DOCUMENT } from "./data/emptyWorkspaceDocument";
import {
  MATERIAL_STAGE_LABELS,
  resolveBookWorkspaceId,
  resolveDraftSectionResourceId,
  resolvePreferredBookResourceId
} from "./data/catalogWorkspace";
import type {
  EditorTextReference,
  EditorTextReferenceNavigation
} from "./types/conversation";
import type {
  CreationTreeReorderPayload,
  DraftFileKind,
  EditorDraftState,
  ResourceSectionActionPayload,
  WorkspaceDocument
} from "./types/workspace";
import {
  longBookResourceId,
  replaceLongBookSummary,
  resolveLongWorkspaceApi
} from "./types/longWorkspace";
import { createConversationPersistenceAdapter } from "./utils/conversationPersistence";
import { createBookConversationEntries } from "./utils/bookConversationEntries";
import {
  editorEntrySearchDocuments,
  editorEntrySearchSources
} from "./utils/editorEntrySearch";
import { searchLocalEditorEntries } from "./composables/useEditorEntrySearch";
import {
  resolveAgentActivityDescriptor,
  resolveAgentActivityNavigationNode,
  parseLongAgentActivityKey
} from "./utils/agentActivityDescriptors";
import { loadGeneralPreferences } from "./utils/generalPreferences";
import { longNavigationNodeId } from "./utils/longWorkspaceResourceTree";
import { useCreativeBookCreation } from "./composables/useCreativeBookCreation";
import {
  LEFT_PANE_MAX,
  LEFT_PANE_MIN,
  useLayoutStore
} from "./stores/layoutStore";
import { useSettingsStore } from "./stores/settingsStore";
import { useCatalogIndexStore } from "./stores/catalogIndexStore";
import { useConversationStore } from "./stores/conversationStore";
import { useLongWorkspaceStore } from "./stores/longWorkspaceStore";

const t = createScopedTranslator("components.workspaceShell");

const appearance = useAppearance();
const layoutStore = useLayoutStore();
const {
  currentView,
  settingsTarget,
  workspaceMainView,
  activePrimaryFeature,
  leftCollapsed,
  rightCollapsed,
  desktopShell,
  leftPaneWidth,
  shellClasses,
  shellStyle
} = storeToRefs(layoutStore);
const {
  reconcilePaneWidths,
  startPaneResize,
  handleResizeKeydown,
  disposeLayout
} = layoutStore;
// Nothing is selected on launch; only an explicit open from the tree sets this.
const selectedResourceId = ref("");
const leftSidebar = ref<InstanceType<typeof LeftSidebar> | null>(null);
const activeCreationResourceId = ref("");
// Catalog documents are immutable snapshots replaced as a unit. Avoid creating
// deep reactive proxies for every document body in a potentially large library.
const documents = shallowRef<WorkspaceDocument[]>([
  { ...EMPTY_WORKSPACE_DOCUMENT }
]);
const editorDrafts = shallowRef<Record<string, EditorDraftState>>({});
const draftRecoveryPersistence = useDraftRecoveryPersistence({
  drafts: editorDrafts,
  api: () => deepwriteApi()?.catalog,
  warning: (message) => uiMessage.warning(message)
});
const nextDraftRecoveryTimestamp = draftRecoveryPersistence.nextTimestamp;
const settingsStore = useSettingsStore();
const {
  generalSettings,
  editorAutoSaveEnabled,
  modelSettings,
  startupAlertMessages,
  workspaceAgentSettings,
  longAgentSettings,
  longAgentLoadError,
  libraryAgentSettings
} = storeToRefs(settingsStore);
const legacyGeneralPreferences = loadGeneralPreferences(uiStorage());
const selectedExpertSectionIds = ref<Record<string, string>>({});
const selectedDraftFileKinds = ref<Record<string, DraftFileKind>>({});
const pendingEditorReferences = ref<EditorTextReference[]>([]);
const editorReferenceNavigation = ref<EditorTextReferenceNavigation>();
const acceptingAgentEditDocumentIds = ref<Set<string>>(new Set());
const acceptingAgentEditWorkspaceIds = ref<Set<string>>(new Set());
const {
  longBookAnalysisFeature,
  longBookDecompositionFeature,
  longBookDecompositionRunning,
  shortBookAnalysisFeature,
  revisionAnalysisFeature,
  revisionAnalysisRunning,
  configureAnalysisModels,
  disposeAnalysisFeatures,
  longBookAnalysisRunning,
  shortBookAnalysisRunning
} = useBookAnalysisFeatures(() => deepwriteApi());
const subagentAuthoringFeature = useLazySubagentAuthoringController({
  api: () => deepwriteApi()
});
// The catalog can contain all manuscript and library bodies. It is never
// mutated in place, so deep observation only adds proxy/allocation overhead.
const catalogIndexStore = useCatalogIndexStore();
const catalogDocumentLoader = useCatalogDocumentLoader({
  catalogIndex: catalogIndexStore,
  reader: () => deepwriteApi()?.catalog,
  documents
});
const documentById = catalogDocumentLoader.documentsById;
const {
  snapshot: catalogSnapshot,
  projection: catalogProjection,
  snapshotLoading: catalogLoading
} = storeToRefs(catalogIndexStore);
const catalogWorkspaceProjection = useCatalogWorkspaceProjectionCoordinator({
  api: () => deepwriteApi()?.catalog,
  index: {
    snapshot: catalogSnapshot,
    projection: catalogProjection,
    ensureSnapshot: (loader) =>
      catalogIndexStore.ensureSnapshot(
        () => takeSidebarRead("catalog") ?? loader()
      )
  },
  documents: {
    values: documents,
    reconcileProjection: (projection) =>
      catalogDocumentLoader.reconcileProjection(projection)
  },
  state: {
    drafts: editorDrafts,
    selectedResourceId,
    activeCreationResourceId
  },
  proposals: {
    all: () => allConversations(),
    resume: (candidates) => resumeRecoveredAutomaticAgentEdits(candidates)
  },
  scheduler: {
    queueMicrotask: (task) => queueMicrotask(task)
  },
  notifications: uiMessage
});
const {
  findBook: catalogBook,
  loadSnapshot: loadCatalogSnapshot,
  notifyRecoveredDrafts,
  recordRecoveredDraftCount,
  reconciledProjection: reconciledCatalogProjection,
  resumeRecoveredAutomaticEditsIfNeeded:
    resumeRecoveredAutomaticAgentEditsIfNeeded,
  dispose: disposeCatalogWorkspaceProjection
} = catalogWorkspaceProjection;
const {
  savingDocumentIds,
  saveConflict,
  saveConflictSubmitting,
  applyAcceptedAgentDocumentLocally,
  refreshBookAfterSuccessfulDocumentSave,
  retryPendingBookReconciliations,
  applySavedLibraryEntry,
  applyUpdatedCatalogLibrary,
  applyCreatedLibraryEntry,
  isCatalogConflict,
  persistEditorDocument,
  persistEditorDocumentWithOutcome,
  keepSaveConflictDraft,
  reloadSaveConflictFromDisk,
  overwriteSaveConflictOnDisk,
  dispose: disposeCatalogDocumentPersistence
} = useCatalogDocumentPersistence({
  api: () => deepwriteApi()?.catalog,
  documents,
  drafts: editorDrafts,
  acceptingWorkspaceIds: acceptingAgentEditWorkspaceIds,
  loader: catalogDocumentLoader,
  catalog: {
    refreshIndex: loadCatalogSnapshot,
    findBook: catalogBook,
    findLibrary: findCatalogLibrary
  },
  nextRecoveryTimestamp: nextDraftRecoveryTimestamp,
  scheduleAutoSave: (documentId) => scheduleEditorAutoSave(documentId),
  notifications: uiMessage
});
const {
  apply: applyDocument,
  cancel: cancelEditorAutoSave,
  dispose: disposeEditorAutoSave,
  drain: drainEditorSaves,
  flush: flushEditorAutoSave,
  manualSavingDocumentIds,
  schedule: scheduleEditorAutoSave,
  scheduleDirty: scheduleDirtyEditorDraftsForAutoSave,
  setComposing: setEditorComposing
} = useEditorAutoSaveCoordinator({
  enabled: editorAutoSaveEnabled,
  drafts: editorDrafts,
  documents,
  timer: window,
  persist: persistEditorDocumentWithOutcome,
  isConflicted: () => saveConflict.value !== null,
  isWriteBlocked: (document) =>
    savingDocumentIds.value.size > 0 ||
    acceptingAgentEditDocumentIds.value.has(document.id) ||
    (document.workspaceId !== undefined &&
      acceptingAgentEditWorkspaceIds.value.has(document.workspaceId)),
  onIdle: async () => {
    await retryPendingBookReconciliations();
    // Editing stays open during runs: automatic agent edits that waited for
    // the user's saves resume once the save lane is quiet.
    if (
      allConversations().some(
        ({ hasPendingEditReview }) => hasPendingEditReview.value
      )
    )
      scheduleQueuedAgentEdits((queued) => queued.automatic);
  },
  onUnexpectedError: (error) =>
    uiMessage.error(formatError(error, t("couldNotSaveEditorDraft")))
});
// Manual saves (Ctrl+S), disabled autosave, and cross-lane workspace writes
// bypass the autosave coordinator's onIdle hook; wake deferred automatic edits
// whenever a document or workspace save lock releases.
watch(
  () =>
    [
      savingDocumentIds.value.size,
      acceptingAgentEditWorkspaceIds.value.size
    ] as const,
  ([nextSaving, nextAccepting], [prevSaving, prevAccepting]) => {
    if (nextSaving >= prevSaving && nextAccepting >= prevAccepting) return;
    if (
      allConversations().some(
        ({ hasPendingEditReview }) => hasPendingEditReview.value
      )
    ) {
      scheduleQueuedAgentEdits((queued) => queued.automatic);
    }
  }
);
const {
  dispose: disposeGeneralSettings,
  drain: drainGeneralSettings,
  load: loadGeneralSettings,
  syncGeneralSettings,
  updateAutoSave: updateEditorAutoSave,
  updateDefaultTextViewMode,
  updateBodyTextFormat,
  updateEditorToolbar,
  updateMoreFeatures,
  sidebar,
  updateLanguage: updateAppLanguage,
  updatePermissionMode,
  updateShowContextUsage,
  updateTextAttachmentMaxCharacters,
  updateContextCompaction,
  generalSwitchEvents,
  updateUseNetworkProxy,
  updateWorkspacePaneLayout
} = useGeneralSettingsCoordinator({
  settings: generalSettings,
  autoSaveEnabled: editorAutoSaveEnabled,
  api: () => deepwriteApi()?.generalSettings,
  publishLoaded: (settings) => settingsStore.markLoaded("general", settings),
  legacyAutoSave: legacyGeneralPreferences.autoSave,
  storage: uiStorage(),
  documentRoot: document.documentElement,
  browserLanguage: () => navigator.language,
  applyApprovalMode: applyDefaultApprovalMode,
  scheduleDirtyAutoSave: scheduleDirtyEditorDraftsForAutoSave,
  cancelAutoSave: cancelEditorAutoSave,
  resumeAutomaticAgentEdits: adoptAutomaticApproval,
  notifications: uiMessage
});

function revealTextPane(): void {
  if (generalSettings.value.workspacePaneLayout === "agent-editor") {
    layoutStore.setPaneCollapsed("right", false);
  }
}
const catalogMutationPending = ref(false);
const createBookDialogOpen = ref(false);
const bookTransferDialogMode = ref<BookTransferDialogMode | null>(null);
const bookShareImport = useBookShareImport({
  api: () => deepwriteApi()?.bookShare,
  notifications: uiMessage,
  confirm: uiConfirm,
  onImported: async () => {
    await Promise.allSettled([
      refreshImportedCatalog(),
      mysteryBridge.loadAllBooks(true),
      loadAgentTeamSettings()
    ]);
  }
});
const longWorkspaceStore = useLongWorkspaceStore();
const {
  longBooks,
  longCatalogDiagnostics,
  activeBookId: activeLongBookId,
  activeBookSummary: activeLongBookSummary,
  workspaceIndex: activeLongWorkspaceIndex,
  selection: activeLongSelection,
  fileContext: activeLongFileContext,
  refreshStatus: longWorkspaceRefreshStatus,
  activeRefreshStatus: activeLongWorkspaceRefreshStatus,
  activeContextReady: activeLongWorkspaceContextReady,
  bookListError: longCatalogLoadError,
  workspaceLoading: longWorkspaceLoading,
  sendPreflightPending: longSendPreflightPending,
  mutationPending: longMutationPending,
  proposalApprovalPending: longProposalApprovalPending,
  structureDialogOpen: longStructureDialogOpen,
  structureAgentsMd: longStructureAgentsMd,
  structureAgentsMdPending: longStructureAgentsMdPending,
  characterCreateTarget: longCharacterCreate,
  worldbuildingItemCreateTarget: longWorldbuildingItemCreate,
  plotPointCreateTarget: longPlotPointCreate,
  chapterCardCreateTarget: longChapterCardCreate,
  draftSectionDeleteTarget: longDraftSectionDelete,
  treeItemDeleteTarget: longTreeItemDelete,
  ledgerCommitDeleteTarget: longLedgerCommitDelete,
  volumeCreateTarget: longVolumeCreate,
  bookActionPending: longBookActionPending,
  manuscriptExportPending: longManuscriptExportPending,
  continuationImportPreview,
  legacySyncPreview,
  legacySyncResult,
  exportTarget: longExportTarget,
  bookRenameTarget: longBookRenameDialog,
  bookRemovalTarget: longBookRemovalDialog
} = storeToRefs(longWorkspaceStore);
const {
  libraryProjectDialog,
  openLibraryCreation,
  externalLibraryImport,
  libraryPackage,
  libraryGroupDialog,
  libraryRemovalDialog,
  libraryEntryClipboardDomain,
  pendingLibraryEntryMove,
  activeLibraryGroup,
  createCatalogLibrary,
  saveCatalogLibraryGroup,
  createCatalogLibraryEntry,
  renameCatalogLibrary,
  renameCatalogLibraryEntry,
  removeCatalogLibraryEntry,
  requestCatalogLibraryEntryMove,
  confirmCatalogLibraryEntryMove,
  confirmLibraryRemoval,
  handleResourceNodeAction
} = useCatalogLibraryTransactionsCoordinator({
  api: () => deepwriteApi()?.catalog,
  libraryPackageApi: () => deepwriteApi()?.libraryPackage,
  snapshot: catalogSnapshot,
  documents,
  drafts: editorDrafts,
  mutationPending: catalogMutationPending,
  findLibrary: findCatalogLibrary,
  ensureDocumentLoaded: (document) => ensureCatalogDocumentLoaded(document),
  refreshCatalog: loadCatalogSnapshot,
  refreshWorkspaceDirectory() {
    return featureHost.loadWorkspaceDirectory();
  },
  advanceDraftProjectRevision: advanceLibraryDraftProjectRevision,
  isConflict: isCatalogConflict,
  prepareProjectsForDuplicate: prepareLibraryProjectsForDuplicate,
  selectDocument(documentId, revealEditor) {
    selectedResourceId.value = documentId;
    if (revealEditor) revealTextPane();
  },
  async navigateToDocumentResource(documentId) {
    const targetNode = findResourceNodeIn(
      resourceTreeSections.value,
      documentId
    );
    if (targetNode) await selectResource(targetNode);
  },
  collectResourceNodeIds: (node) => collectResourceNodeIds(node),
  disposeLibraryConversation,
  notifications: uiMessage
});

const conversationStore = useConversationStore();
const {
  controllers: conversationControllers,
  scopesByKey: conversationScopesByKey,
  controllerRegistryRevision
} = storeToRefs(conversationStore);
// These stores deliberately keep Map identity stable so the lazy proposal
// coordinator can retain a registry reference while controllers are added.
const conversations = conversationControllers.value;
const conversationScopes = conversationScopesByKey.value;
const conversationPersistenceAdapter = createConversationPersistenceAdapter(
  deepwriteApi()?.conversationPersistence,
  {
    storage: uiStorage(),
    beforeClose: async (context) => {
      await graphs.flushSave();
      context?.checkpoint?.("floating-documents");
      const blocked = await floatingDocuments.flushAll(context);
      if (blocked || context?.isCancelled()) return blocked ?? "cancelled";
      context?.checkpoint?.("mystery-editor");
      if (!(await mysteryBridge.navigationPort.saveActiveEditorBeforeLeaving()))
        throw new Error(t("couldNotSaveEditorDraft"));
      context?.checkpoint?.("long-editor");
      if (
        context?.isCancelled() ||
        !(await saveActiveLongEditorBeforeLeaving())
      )
        return "cancelled";
      if (context?.isCancelled()) return "cancelled";
      context?.checkpoint?.("catalog-write-queue");
      await drainEditorSaves();
      context?.checkpoint?.("general-settings");
      await drainGeneralSettings({ strict: true });
      context?.checkpoint?.("appearance");
      await appearance.flush();
      context?.checkpoint?.("draft-recovery");
      await draftRecoveryPersistence.flush({ strict: true });
      return floatingDocuments.pendingCloseReason();
    },
    afterClose: async (context) => {
      context?.checkpoint?.("draft-recovery-final");
      await draftRecoveryPersistence.flush({ strict: true });
      return floatingDocuments.pendingCloseReason();
    }
  }
);
const conversationRuntimeRegistry = useConversationRuntimeRegistryCoordinator({
  store: conversationRuntimeRegistryStorePort(conversationStore),
  persistenceAdapter: conversationPersistenceAdapter,
  modelSettings,
  permissionMode: () => generalSettings.value.permissionMode,
  defaultExternalAgent: (scope) =>
    defaultExternalAgentForScope(
      generalSettings.value.defaultExternalAgent,
      scope,
      liveWorkspaceDocuments.value
    ),
  createController: (hooks) =>
    useAgentConversation({
      api: () => deepwriteApi(),
      contextCompactionBudgetTokens: () =>
        generalSettings.value.contextCompaction.budgetTokens,
      experimentalAntigravityEnabled: () =>
        generalSettings.value.experimentalAntigravity,
      onContextWarning: (message) => uiMessage.warning(message),
      onRunFinished: (runId) => {
        scheduleQueuedAgentEdits((queued) => queued.runId === runId);
      },
      onRecoverAutomaticEdits: async () => {
        resumeRecoveredAutomaticAgentEditsIfNeeded();
        scheduleQueuedAgentEdits((queued) => queued.automatic);
        await drainProposalCoordinator();
      },
      ...hooks
    }),
  resumeRecovered: (controllers) =>
    resumeRecoveredAutomaticAgentEditsIfNeeded(controllers),
  notifications: uiMessage
});
const {
  allConversations,
  applyModelSettingsToConversations,
  conversationForKey,
  dispose: disposeConversationRuntimeRegistry,
  disposePersistence: disposeConversationPersistence,
  hydrateConversationPreferences,
  removeAgentRunPreferences,
  synchronizeAgentRunPreferences,
  synchronizeSessionAgentModelSelection
} = conversationRuntimeRegistry;
const handledWorkspaceMutationEventIds = new Set<string>();
const manualUi = provideManualRevisionUi(
  (target) => {
    if (target.workspace === "mystery")
      void mysteryBridge.navigationPort.selectTarget(target.target);
    else if (target.workspace === "long")
      void selectLongEntrySearchResult(target.fileId, navigateToApprovalTarget);
    else {
      const doc = liveWorkspaceDocuments.value.find(
        (d) =>
          d.workspaceId === target.bookId &&
          d.catalogDocumentId === target.documentId
      );
      if (doc)
        void selectEditorEntrySearchResult(doc.id, navigateToApprovalTarget);
    }
  },
  (request) => void reviewAgentEdit(request),
  (input) => void locateAcceptedEditProposal(input),
  {
    books: () =>
      resourceTreeSections.value
        .filter(({ id }) => id === "creation")
        .flatMap(({ nodes }) => nodes)
        .flatMap((node) => {
          const book = manualRevisionBookFromNode(node);
          return book ? [book] : [];
        }),
    async open({ workspace, bookId }) {
      if (isActiveBook(workspace, bookId)) return true;
      if (!(await openExternalTarget({ kind: workspace, id: bookId })))
        return false;
      await nextTick();
      return isActiveBook(workspace, bookId);
    }
  }
);
function isActiveBook(
  workspace: ManualRevisionWorkspace,
  bookId: string
): boolean {
  if (workspace === "long") return activeLongBookId.value === bookId;
  if (workspace === "mystery")
    return mysteryBridge.activeBookId.value === bookId;
  return (
    !activeLongBookId.value &&
    !mysteryBridge.activeBookId.value &&
    activeDocument.value.workspaceId === bookId
  );
}
const mysteryBridge = useMysteryShellBridge({
  createBookDialogOpen,
  selectedResourceId,
  deactivateLongBook: () => deactivateActiveLongBook(),
  saveLongEditor: () => saveActiveLongEditorBeforeLeaving(),
  showConversation: () => featureHost.showConversation(),
  fallbackResourceId: () => defaultCreationResourceId(),
  conversationForKey,
  findConversation: (key) => conversationStore.controllerForKey(key),
  loadLongBooks: (opts) => loadLongBookList(opts),
  notifications: uiMessage
});
const {
  collectResourceNodeIds,
  longBookResourceNodes,
  preferredLongResourceIdForSelection,
  resourceTreeLookup,
  resourceTreeSections,
  synchronizeSelectedLongResourceForLayout,
  updateBookPreference
} = useWorkspaceResourceTreeCoordinator({
  catalogProjection,
  longBooks,
  longCatalogDiagnostics,
  activeLongBookId,
  activeLongWorkspaceIndex,
  activeLongSelection,
  ...mysteryBridge.treePorts,
  selectedResourceId,
  storage: () => uiStorage(),
  notifications: uiMessage
});

async function prepareDeviceSync() {
  const { prepareDeviceSyncEditors } =
    await import("./composables/deviceSyncEditorGate");
  return prepareDeviceSyncEditors({
    documents,
    drafts: editorDrafts,
    drain: drainEditorSaves,
    save: persistEditorDocumentWithOutcome,
    saveLong: () => saveActiveLongEditorBeforeLeaving()
  });
}
const featureHost = useWorkspaceFeatureHostCoordinator({
  api: () => deepwriteApi(),
  view: {
    current: currentView,
    settingsTarget,
    workspaceMain: workspaceMainView,
    activeLongBookId,
    activeMysteryBookId: mysteryBridge.activeBookId
  },
  settingsStore,
  catalogSnapshot,
  features: {
    longBookAnalysis: longBookAnalysisFeature,
    longBookDecomposition: longBookDecompositionFeature,
    shortBookAnalysis: shortBookAnalysisFeature,
    revisionAnalysis: revisionAnalysisFeature,
    subagentAuthoring: subagentAuthoringFeature
  },
  actions: {
    prepareDeviceSync,
    saveActiveEditorBeforeLeaving: async () =>
      (await mysteryBridge.navigationPort.saveActiveEditorBeforeLeaving()) &&
      saveActiveLongEditorBeforeLeaving(),
    newShortConversation: () => newShortConversation(),
    newLongConversation: () => newLongConversation(),
    ...mysteryBridge.featureHostActions
  },
  loaders: {
    loadSyncLongBooks: () => loadLongBookList(),
    refreshSyncLongBook: (id) => refreshActiveLongWorkspace(id),
    loadModelSettings: () => loadModelSettings(),
    loadSiteOfficialModels: () => loadSiteOfficialModels("navigation"),
    loadShortAndScriptAgentSettings: () => loadShortAndScriptAgentSettings(),
    ensureLongAgentSettingsLoaded: () => ensureLongAgentSettingsLoaded(),
    loadWorkspaceAgentSettings: () => loadWorkspaceAgentSettings(),
    loadAgentTeamSettings: () => loadAgentTeamSettings(),
    loadLibraryAgentSettings: () => loadLibraryAgentSettings(),
    loadCatalogSnapshot: () => loadCatalogSnapshot()
  },
  notifications: uiMessage
});

const {
  isLongWorkspaceActive,
  isMysteryWorkspaceActive,
  activeFeature,
  workspaceFeatureModule,
  marketplaceDisplayName
} = featureHost;

const longWorkspacePresentation = useLongWorkspacePresentationCoordinator({
  isLongWorkspaceActive,
  long: {
    activeBookId: activeLongBookId,
    activeBookSummary: activeLongBookSummary,
    workspaceIndex: activeLongWorkspaceIndex,
    selection: activeLongSelection,
    fileContext: activeLongFileContext,
    contextReady: activeLongWorkspaceContextReady,
    agentSettings: longAgentSettings,
    refreshStatus: activeLongWorkspaceRefreshStatus,
    sendPreflightPending: longSendPreflightPending,
    proposalApprovalPending: longProposalApprovalPending
  },
  catalog: {
    documents
  },
  conversations: {
    controllers: conversationControllers,
    scopesByKey: conversationScopesByKey
  },
  edits: {
    acceptingDocumentIds: acceptingAgentEditDocumentIds,
    acceptingWorkspaceIds: acceptingAgentEditWorkspaceIds,
    savingDocumentIds
  }
});
const {
  activeLongRoot,
  activeLongAgentRoot,
  activeLongAgentProfile,
  activeLongRuntimeContext,
  longEditorLocked,
  longEditorLockedReason,
  editorLocked,
  editorLockedLabel,
  editorSaving,
  buildLongLibraryAttachmentsForProfile,
  filterLongReadableAttachmentsForProfile,
  longCatalogContextDocuments,
  agentRunScopeHasWriteBarrier
} = longWorkspacePresentation;
const {
  workspaceProposals: longWorkspaceProposals,
  activeConversationProposalItems: activeLongConversationProposalItems,
  conversationKey: longConversationKey,
  conversationForProposalEvent: longConversationForProposalEvent,
  refreshWorkspaceAfterProposal: refreshLongProposalWorkspace,
  stopBookAgentRuns: stopLongBookAgentRuns,
  disposeBookProposalState: disposeLongBookProposalState,
  disposeBookConversations: disposeLongBookConversations,
  stopActiveGeneration: stopLongGenerationCommand,
  approveProposal: approveLongProposal,
  rejectProposal: rejectLongProposal,
  retryProposalPreview: retryLongProposalPreview,
  locateAcceptedProposal: locateAcceptedLongProposal,
  dispose: disposeLongProposalRuntime
} = useLongProposalRuntimeCoordinator({
  beforeLongBatch: manualUi.beforeLongBatch,
  state: {
    activeBookId: activeLongBookId,
    activeBookSummary: activeLongBookSummary,
    workspaceIndex: activeLongWorkspaceIndex,
    proposalApprovalPending: longProposalApprovalPending
  },
  api: resolveLongWorkspaceApi,
  conversations: {
    byKey: conversations,
    remove: (key, options) => conversationStore.removeController(key, options),
    active: () => activeLongConversation.value
  },
  workspace: {
    saveActiveEditorChanges: () => saveActiveLongEditorChanges(),
    refreshActiveWorkspace: (bookId) => refreshActiveLongWorkspace(bookId),
    refreshBookList: () => loadLongBookList({ force: true })
  },
  removeAgentRunPreferences,
  navigateToAcceptedProposal: async (item) => {
    const { resolveLongProposalApprovalTarget } =
      await import("./utils/approvalNavigation");
    return navigateToApprovalTarget(resolveLongProposalApprovalTarget(item));
  },
  notifications: uiMessage
});
const {
  editor: longWorkspaceEditor,
  loadBookList: loadLongBookList,
  saveActiveEditorChanges: saveActiveLongEditorChanges,
  saveActiveEditorBeforeLeaving: saveActiveLongEditorBeforeLeaving,
  openBook: openLongBook,
  refreshActiveWorkspace: refreshActiveLongWorkspace,
  refreshAfterBackgroundWrite: refreshLongWorkspaceAfterBackgroundWrite,
  selectWorkspaceFile: selectLongWorkspaceFile,
  selectCharacterTab: selectLongCharacterTab,
  selectPlotPointTab: selectLongPlotPointTab,
  handleFileContextChange: handleLongFileContextChange,
  handleDocumentSaved: handleLongDocumentSaved,
  retryActiveRefresh: retryActiveLongWorkspaceRefresh,
  refreshOnWindowFocus: refreshLongWorkspaceOnWindowFocus,
  invalidateRefresh: invalidateLongWorkspaceRefresh,
  deactivateActiveBook: deactivateActiveLongBook,
  clearActiveBook: clearActiveLongBook,
  activateOpenedBook: activateOpenedLongBook,
  dispose: disposeLongWorkspaceSession
} = useLongWorkspaceSessionCoordinator({
  store: longWorkspaceStore,
  state: {
    longBooks,
    activeBookId: activeLongBookId,
    activeBookSummary: activeLongBookSummary,
    workspaceIndex: activeLongWorkspaceIndex,
    selection: activeLongSelection,
    fileContext: activeLongFileContext,
    refreshStatus: longWorkspaceRefreshStatus,
    activeRefreshStatus: activeLongWorkspaceRefreshStatus
  },
  api: resolveLongWorkspaceApi,
  isWorkspaceActive: () => isLongWorkspaceActive.value,
  prepareOpenDependencies: () =>
    Promise.all([loadModelSettings(), ensureLongAgentSettingsLoaded()]),
  activateProposalBook: (bookId) => longWorkspaceProposals.activateBook(bookId),
  synchronizeSelectedResourceForLayout:
    synchronizeSelectedLongResourceForLayout,
  async selectFallbackAfterClear() {
    const fallback = resourceTreeSections.value
      .find(({ id }) => id === "creation")
      ?.nodes.find((node) => !node.longBookId && !node.mysteryBookId);
    if (fallback) {
      await selectResource(fallback);
    } else {
      selectedResourceId.value = "";
    }
  },
  notifications: uiMessage,
  scheduler: {
    setTimeout: (task, delayMs) => window.setTimeout(task, delayMs),
    clearTimeout: (handle) => window.clearTimeout(handle)
  }
});

const {
  request: requestDeleteLongLedgerCommit,
  close: closeDeleteLongLedgerCommit,
  confirm: confirmDeleteLongLedgerCommit
} = useLongLedgerCommitDeletionCoordinator({
  api: resolveLongWorkspaceApi,
  activeBookId: activeLongBookId,
  workspaceIndex: activeLongWorkspaceIndex,
  target: longLedgerCommitDelete,
  pending: longBookActionPending,
  saveActiveEditorChanges: saveActiveLongEditorChanges,
  refreshActiveWorkspace: refreshActiveLongWorkspace,
  notifications: uiMessage
});

function updateLongWorkspaceEditorPort(
  port: LongWorkspaceEditorPort | null
): void {
  longWorkspaceEditor.value = port;
}

const {
  activeAgentDocument,
  activeBaseDocument,
  activeCharacterItemTabs,
  activeDocument,
  activeEditorDraft,
  activeEditorSectionId,
  activeEditorSectionTabs,
  activeExpertSectionId,
  activeLibraryBoundToBook,
  activePromptDocument,
  activeRightPanePreferenceKey,
  canCreateEditorSection,
  canDeleteEditorSection,
  clearEditorSelectionReferences,
  dispose: disposeWorkspaceResources,
  documentForResourceId,
  draftDirectoryForResourceId,
  draftFileDocument,
  editorCreateSectionLabel,
  editorDeleteSectionLabel,
  editorSectionTabsLabel,
  editorShowsCharacterItemTabs,
  ensureCatalogDocumentLoaded,
  ensureCatalogDocumentsLoaded,
  defaultCreationResourceId,
  fallbackCreationResourceId: resolveFallbackCreationResourceId,
  findResourceNodeIn,
  findResourceNodeWhere,
  hydratedCatalogSnapshot,
  insertEditorSelectionReference,
  liveDocument,
  liveWorkspaceDocuments,
  locateEditorSelectionReference,
  openIdentityBook,
  openExternalTarget,
  promptDocumentForResourceId,
  removeEditorSelectionReference,
  resourceIdForDocumentId,
  resourceNode,
  selectDraftFile,
  selectExpertSection,
  selectEditorEntrySearchResult,
  selectLongEntrySearchResult,
  selectResource,
  shortCatalogContextDocuments,
  showEditorDeleteSection,
  snapshotLiveWorkspaceDocuments
} = useWorkspaceResourceNavigation({
  state: {
    selectedResourceId,
    activeCreationResourceId,
    selectedExpertSectionIds,
    selectedDraftFileKinds,
    pendingEditorReferences,
    editorReferenceNavigation,
    documents,
    editorDrafts
  },
  catalog: {
    snapshot: catalogSnapshot,
    projection: catalogProjection,
    reconciledProjection: reconciledCatalogProjection,
    pendingInitialLoad: catalogWorkspaceProjection.pendingInitialLoad,
    loader: catalogDocumentLoader,
    findBook: catalogBook
  },
  tree: {
    sections: resourceTreeSections,
    lookup: resourceTreeLookup
  },
  longNavigation: {
    books: longBooks,
    activeBookId: activeLongBookId,
    activeBookSummary: activeLongBookSummary,
    workspaceIndex: activeLongWorkspaceIndex,
    activeRoot: activeLongRoot,
    workspaceActive: isLongWorkspaceActive,
    saveActiveEditorBeforeLeaving: saveActiveLongEditorBeforeLeaving,
    openBook: openLongBook,
    selectWorkspaceFile: selectLongWorkspaceFile,
    deactivateActiveBook: deactivateActiveLongBook
  },
  mysteryNavigation: mysteryBridge.navigationPort,
  emptyDocument: EMPTY_WORKSPACE_DOCUMENT,
  showConversation: featureHost.showConversation,
  revealEditor: () => {
    revealTextPane();
  },
  notifications: uiMessage
});
longWorkspacePresentation.bindEditor({
  selectedResourceId,
  activeDocument: activeBaseDocument,
  activeAgentDocument,
  promptDocumentForResourceId
});

const {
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
  dispose: disposeLongBookLifecycle
} = useLazyLongBookLifecycleCoordinator({
  api: resolveLongWorkspaceApi,
  state: {
    longBooks,
    activeBookId: activeLongBookId,
    activeBookSummary: activeLongBookSummary,
    workspaceIndex: activeLongWorkspaceIndex,
    refreshStatus: longWorkspaceRefreshStatus,
    mutationPending: longMutationPending,
    bookActionPending: longBookActionPending,
    manuscriptExportPending: longManuscriptExportPending,
    continuationImportPreview,
    legacySyncPreview,
    legacySyncResult,
    structureDialogOpen: longStructureDialogOpen,
    structureAgentsMd: longStructureAgentsMd,
    structureAgentsMdPending: longStructureAgentsMdPending,
    exportTarget: longExportTarget,
    bookRenameTarget: longBookRenameDialog,
    bookRemovalTarget: longBookRemovalDialog,
    createBookDialogOpen,
    selectedResourceId
  },
  session: {
    activateOpenedBook: activateOpenedLongBook,
    loadAgentSettings: () => loadLongAgentSettings(),
    saveActiveEditorChanges: saveActiveLongEditorChanges,
    saveActiveEditorBeforeLeaving: saveActiveLongEditorBeforeLeaving,
    openBook: openLongBook,
    refreshActiveWorkspace: refreshActiveLongWorkspace,
    clearActiveBook: clearActiveLongBook,
    invalidateWorkspaceRefresh: invalidateLongWorkspaceRefresh,
    selectWorkspaceFile: selectLongWorkspaceFile
  },
  workflow: {
    stopBookAgentRuns: stopLongBookAgentRuns,
    quarantineBook: (bookId) => longWorkspaceProposals.discardBook(bookId),
    reactivateBook: (bookId) => longWorkspaceProposals.activateBook(bookId),
    disposeBookProposalState: disposeLongBookProposalState
  },
  conversations: {
    disposeBookConversations: disposeLongBookConversations
  },
  catalog: {
    loadBookList: loadLongBookList,
    refreshWorkspaceDirectory: featureHost.loadWorkspaceDirectory
  },
  resources: {
    async selectBook(bookId) {
      const target = longBookResourceNodes.value.find(
        (node) => node.longBookId === bookId
      );
      if (target) await selectResource(target);
    },
    showConversation: featureHost.showConversation,
    revealEditor: () => {
      revealTextPane();
    }
  },
  manuscript: {
    available: () => Boolean(deepwriteApi()),
    exportLong(input) {
      const desktop = deepwriteApi();
      if (!desktop) {
        throw new Error(
          t("theDesktopRuntimeDisconnectedTheNovelCannotBeExported")
        );
      }
      return desktop.manuscript.exportLong(input);
    }
  },
  scheduler: {
    settleUi: () => nextTick()
  },
  notifications: uiMessage
});

const {
  longWorldbuildingSyncBookOptions,
  requestCreateLongDraftSection,
  handleLongDraftSectionAction,
  handleCreateLongTreeItem,
  handleLongTreeItemAction,
  handleReorderLongTreeNode,
  confirmDeleteLongTreeItem,
  confirmDeleteLongDraftSection,
  renameLongCharacter,
  renameLongStructureTitle,
  openLongCharacterCreate,
  openLongWorldbuildingItemCreate,
  openLongVolumeCreate,
  openLongPlotPointCreate,
  saveLongVolumeOutline,
  saveLongPlotPointContent,
  createLongVolume,
  createLongWorldbuildingItem,
  createLongPlotPoint,
  createLongChapterCard,
  handleActiveLongStructureMutation,
  previewActiveLongStructureMutation,
  handleLongWorldbuildingSync,
  previewActiveLongNavigationStructure,
  deleteActiveLongNavigationStructure,
  createLongCharacter,
  closeLongStructureDialog,
  closeLongCharacterCreate,
  closeLongWorldbuildingItemCreate,
  closeLongPlotPointCreate,
  closeLongChapterCardCreate,
  closeLongDraftSectionDelete,
  closeLongTreeItemDelete,
  closeLongVolumeCreate,
  dispose: disposeLongStructureTransactions
} = useLazyLongStructureTransactionsCoordinator({
  api: resolveLongWorkspaceApi,
  state: {
    longBooks,
    activeBookId: activeLongBookId,
    activeBookSummary: activeLongBookSummary,
    workspaceIndex: activeLongWorkspaceIndex,
    selection: activeLongSelection,
    mutationPending: longBookActionPending,
    structureDialogOpen: longStructureDialogOpen,
    characterCreateTarget: longCharacterCreate,
    worldbuildingItemCreateTarget: longWorldbuildingItemCreate,
    plotPointCreateTarget: longPlotPointCreate,
    chapterCardCreateTarget: longChapterCardCreate,
    draftSectionDeleteTarget: longDraftSectionDelete,
    treeItemDeleteTarget: longTreeItemDelete,
    volumeCreateTarget: longVolumeCreate,
    selectedResourceId
  },
  session: {
    saveActiveEditorChanges: saveActiveLongEditorChanges,
    saveActiveEditorBeforeLeaving: saveActiveLongEditorBeforeLeaving,
    openBook: openLongBook,
    refreshActiveWorkspace: refreshActiveLongWorkspace,
    refreshWorkspaceAfterProposal: refreshLongProposalWorkspace,
    selectWorkspaceFile: selectLongWorkspaceFile,
    editor: longWorkspaceEditor
  },
  resources: {
    node: resourceNode,
    select: selectResource,
    synchronizeSelectedResourceForLayout:
      synchronizeSelectedLongResourceForLayout,
    revealEditor: () => {
      revealTextPane();
    }
  },
  notifications: uiMessage
});

const {
  plotStructureBookId,
  plotStructureBook,
  writingContext,
  writingContextLoading,
  writingContextPending,
  saveWritingContext,
  characterItemDialog,
  pendingExpertSectionCreation,
  pendingExpertSectionDeletion,
  legacyDraftSectionConversationKeys,
  prepareBookMutation,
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
  dispose: disposeShortWorkspaceStructure
} = useShortWorkspaceStructureCoordinatorWithContext({
  api: () => deepwriteApi()?.catalog,
  state: {
    documents,
    drafts: editorDrafts,
    mutationPending: catalogMutationPending,
    selectedResourceId,
    activeCreationResourceId,
    selectedExpertSectionIds,
    selectedDraftFileKinds,
    savingDocumentIds,
    acceptingDocumentIds: acceptingAgentEditDocumentIds,
    acceptingWorkspaceIds: acceptingAgentEditWorkspaceIds
  },
  catalog: {
    projection: catalogProjection,
    findBook: catalogBook,
    refresh: loadCatalogSnapshot,
    isConflict: isCatalogConflict
  },
  saves: {
    conflict: saveConflict,
    drain: drainEditorSaves,
    cancel: cancelEditorAutoSave,
    persist: persistEditorDocument
  },
  resources: {
    sections: resourceTreeSections,
    activeDocument,
    activeCharacterItemTabs,
    activeExpertSectionId,
    documentForResourceId,
    resourceIdForDocumentId,
    resourceNode,
    draftDirectoryForResourceId,
    draftFileDocument,
    ensureDocumentLoaded: ensureCatalogDocumentLoaded,
    liveDocument,
    selectResource,
    async revealCatalogBook(projectId) {
      const targetResourceId = resolvePreferredBookResourceId(
        catalogProjection.value ?? undefined,
        projectId
      );
      const targetNode = targetResourceId
        ? findResourceNodeIn(resourceTreeSections.value, targetResourceId)
        : undefined;
      if (targetNode) await selectResource(targetNode);
    }
  },
  conversations: {
    forKey: conversationForKey,
    entries: () => conversations.entries(),
    hasWriteBarrier: agentRunScopeHasWriteBarrier,
    remove: (key, options) => conversationStore.removeController(key, options)
  },
  refreshWorkspaceDirectory: featureHost.loadWorkspaceDirectory,
  notifications: uiMessage
});

function handleReorderCreationTreeNode(
  payload: CreationTreeReorderPayload
): void {
  void import("./composables/dispatchCreationTreeReorder").then(
    ({ dispatchCreationTreeReorder }) =>
      dispatchCreationTreeReorder(payload, {
        reorderShortTreeNode,
        handleReorderLongTreeNode
      })
  );
}

const shortBookConversationEntries = createBookConversationEntries(
  () => conversations.entries(),
  conversationScopes
);

const shortBookLifecycle = useLazyShortBookLifecycleCoordinator({
  state: {
    catalogMutationPending,
    createBookDialogOpen,
    documents,
    drafts: editorDrafts,
    selectedResourceId,
    activeCreationResourceId,
    selectedExpertSectionIds,
    selectedDraftFileKinds
  },
  catalog: {
    api: () => deepwriteApi()?.catalog,
    book: catalogBook,
    refresh: loadCatalogSnapshot,
    refreshWorkspaceDirectory: featureHost.loadWorkspaceDirectory,
    isConflict: isCatalogConflict
  },
  preparation: {
    prepareBookMutation
  },
  structure: {
    duplicateBook: duplicateCatalogBook,
    openStructure: openPlotStructureDialog
  },
  conversations: {
    async stopBookRuns(bookId) {
      const stopped = await Promise.all(
        shortBookConversationEntries(bookId).flatMap(([, conversation]) =>
          conversation.isBusy.value ? [conversation.stopGeneration()] : []
        )
      );
      if (stopped.some((accepted) => !accepted)) {
        throw new Error(t("theAgentCouldNotStopSafelyTheWorkOperation"));
      }
    },
    disposeBook(bookId, options) {
      for (const [key] of shortBookConversationEntries(bookId)) {
        conversationStore.removeController(key, {
          clearPersistence: options.clearPersistence
        });
      }
    },
    removeRunPreferences: (scope) => removeAgentRunPreferences(scope)
  },
  resources: {
    async selectPreferredBook(bookId) {
      const targetResourceId = resolvePreferredBookResourceId(
        catalogProjection.value ?? undefined,
        bookId
      );
      const target = targetResourceId
        ? findResourceNodeIn(resourceTreeSections.value, targetResourceId)
        : undefined;
      if (!target) return false;
      await selectResource(target);
      return (
        resolveBookWorkspaceId(
          catalogProjection.value ?? undefined,
          selectedResourceId.value
        ) === bookId
      );
    },
    settleUi: () => nextTick(),
    fallbackCreationResourceId(excludedBookId) {
      const fallback = resolveFallbackCreationResourceId(
        resourceTreeSections.value,
        selectedResourceId.value
      );
      if (
        resolveBookWorkspaceId(
          catalogProjection.value ?? undefined,
          fallback
        ) !== excludedBookId
      ) {
        return fallback;
      }
      return (
        catalogProjection.value?.draftDirectories.find(
          (directory) => directory.workspaceId !== excludedBookId
        )?.id ??
        documents.value.find(
          (document) =>
            document.domain === "creation" &&
            document.workspaceId !== excludedBookId
        )?.id ??
        ""
      );
    }
  },
  legacy: {
    hasBook: (target) =>
      !catalogBook(target.bookId) && Boolean(resourceNode(target.bookId)),
    rename(target, label) {
      const resourceIds = new Set(target.resourceIds);
      documents.value = documents.value.map((document) =>
        document.workspaceId !== target.bookId && !resourceIds.has(document.id)
          ? document
          : {
              ...document,
              path: document.path.length
                ? [label, ...document.path.slice(1)]
                : [label],
              ...(document.workspaceId === target.bookId
                ? { workspaceTitle: label }
                : {})
            }
      );
      updateBookPreference(target.bookId, { label });
    },
    updateBindings(target, payload) {
      updateBookPreference(
        target.bookId,
        payload.domain === "skill"
          ? {
              skillLibraryIds: [
                ...new Set(Object.values(payload.linksByKind).flat())
              ]
            }
          : {
              materialLibraryIds: [
                ...new Set(Object.values(payload.linksByKind).flat())
              ]
            }
      );
    },
    remove(target) {
      const resourceIds = new Set(target.resourceIds);
      documents.value = documents.value.filter(
        (document) =>
          document.workspaceId !== target.bookId &&
          !resourceIds.has(document.id)
      );
      updateBookPreference(target.bookId, { removed: true });
    }
  },
  manuscript: {
    api: () => deepwriteApi()?.manuscript,
    ensureDocumentsLoaded: ensureCatalogDocumentsLoaded,
    shortBodyTextFormat: () => generalSettings.value.bodyTextFormats.short
  },
  clipboard: {
    writeText: (text) => navigator.clipboard.writeText(text)
  },
  notifications: uiMessage
});
const {
  bookDialogMode,
  activeBook,
  exportBookTarget,
  manuscriptExportPending,
  openBookDialog,
  closeBookDialog,
  openBookExportDialog,
  closeBookExportDialog,
  renameBook,
  removeBook,
  deleteBook,
  exportBookManuscript,
  dispose: disposeShortBookLifecycle
} = shortBookLifecycle;
const {
  createFromTemplate,
  closeCreateBookDialog,
  openCreateBookDialog,
  createCreativeBook
} = useCreativeBookCreation({
  open: createBookDialogOpen,
  pending: () =>
    catalogMutationPending.value ||
    longMutationPending.value ||
    mysteryBridge.mutationPending.value,
  settings: workspaceAgentSettings,
  catalog: catalogSnapshot,
  createShort: (input) => shortBookLifecycle.createBook(input),
  createLong: createLongBook,
  createMystery: mysteryBridge.createMysteryBook
});
const workspaceDialogModule = useWorkspaceDialogModuleCoordinator({
  startup: {
    messages: startupAlertMessages
  },
  save: {
    conflict: saveConflict,
    submitting: saveConflictSubmitting
  },
  shortStructure: {
    expertCreation: pendingExpertSectionCreation,
    expertDeletion: pendingExpertSectionDeletion,
    characterDialog: characterItemDialog,
    plotBookId: plotStructureBookId,
    plotBook: plotStructureBook,
    writingContext,
    writingContextLoading,
    writingContextPending
  },
  longStructure: {
    characterCreation: longCharacterCreate,
    worldbuildingItemCreation: longWorldbuildingItemCreate,
    plotPointCreation: longPlotPointCreate,
    chapterCardCreation: longChapterCardCreate,
    draftDeletion: longDraftSectionDelete,
    treeDeletion: longTreeItemDelete,
    ledgerCommitDeletion: longLedgerCommitDelete,
    volumeCreation: longVolumeCreate,
    dialogOpen: longStructureDialogOpen,
    agentsMd: longStructureAgentsMd,
    agentsMdPending: longStructureAgentsMdPending,
    syncBookOptions: longWorldbuildingSyncBookOptions
  },
  longLifecycle: {
    continuationPreview: continuationImportPreview,
    legacyPreview: legacySyncPreview,
    legacyResult: legacySyncResult,
    mutationPending: longMutationPending,
    activeBookSummary: activeLongBookSummary,
    activeBookId: activeLongBookId,
    workspaceIndex: activeLongWorkspaceIndex,
    bookActionPending: longBookActionPending,
    renameTarget: longBookRenameDialog,
    removalTarget: longBookRemovalDialog,
    exportTarget: longExportTarget,
    manuscriptExportPending: longManuscriptExportPending
  },
  shortLifecycle: {
    exportTarget: exportBookTarget,
    manuscriptExportPending,
    createDialogOpen: createBookDialogOpen,
    createFromTemplate,
    transferMode: bookTransferDialogMode,
    resourceMode: bookDialogMode,
    activeBookTarget: activeBook
  },
  library: {
    removalDialog: libraryRemovalDialog,
    projectDialog: libraryProjectDialog,
    externalLibraryImportDialog: externalLibraryImport.dialog,
    packageExportDialog: libraryPackage.exportDialog,
    packageExporting: libraryPackage.exporting,
    packageImportDialog: libraryPackage.importDialog,
    packageChoosing: libraryPackage.choosing,
    packageImporting: libraryPackage.importing,
    entryMove: pendingLibraryEntryMove,
    groupDialog: libraryGroupDialog,
    activeGroup: activeLibraryGroup
  },
  catalog: {
    snapshot: catalogSnapshot,
    loading: catalogLoading,
    mutationPending: catalogMutationPending,
    materialStageOptions(materialKind) {
      return (MATERIAL_KIND_ALLOWED_STAGES[materialKind] ?? []).map(
        (value) => ({
          value,
          label: MATERIAL_STAGE_LABELS[value]
        })
      );
    }
  }
});

const {
  loadModelSettings,
  refreshModelSettings,
  loadAppAlerts,
  closeStartupAlert,
  loadModelUsage,
  loadSiteOfficialModels,
  saveSiteOfficialToken,
  clearSiteOfficialToken,
  refreshSiteOfficialModels,
  refreshSiteOfficialModelCatalog,
  setSiteOfficialModelEnabled,
  saveModelSettings,
  refreshFreeModels,
  setFreeModelEnabled,
  testModel,
  cancelModelTest,
  loadShortAndScriptAgentSettings,
  loadLongAgentSettings,
  ensureLongAgentSettingsLoaded,
  loadWorkspaceAgentSettings,
  loadAgentTeamSettings,
  createAgentTeam,
  renameAgentTeam,
  deleteAgentTeam,
  duplicateAgentTeam,
  downloadAgentTeam,
  installAgentTeam,
  setAgentTeamEnabled,
  saveAgentTeamSettings,
  loadLibraryAgentSettings,
  saveLibraryAgentSettings,
  resetLibraryAgentSettings
} = useSettingsFeatureCoordinator({
  api: () => deepwriteApi(),
  settingsStore,
  notifications: uiMessage,
  onModelsLoaded(settings) {
    configureAnalysisModels(settings.models, settings.defaultModelId);
    applyModelSettingsToConversations(settings);
  }
});

conversationForKey("general");
const chatAssistant = useChatAssistant({
  ensureModelSettingsLoaded: loadModelSettings,
  persistenceAdapter: conversationPersistenceAdapter
});

const proposalEditQueueBridge = {
  hasQueued: (): boolean => false
};
const {
  activeConversation: activeLongConversation,
  availableMaterialReferences: activeLongMaterialReferences,
  availableSkillReferences: activeLongSkillReferences,
  dispose: disposeLongConversation,
  newConversation: newLongConversation,
  selectAgentTeamMode: selectLongAgentTeamMode,
  selectApprovalMode: selectLongApprovalMode,
  selectConversation: selectLongConversation,
  selectModel: selectLongModel,
  selectTemperature: selectLongTemperature,
  selectThinking: selectLongThinking,
  sendLongMessage,
  stopGeneration: stopLongGeneration,
  updateDraft: updateLongComposerDraft,
  useSuggestion: useLongSuggestion
} = useLongConversationCoordinator({
  state: {
    activeBookId: activeLongBookId,
    activeBookSummary: activeLongBookSummary,
    workspaceIndex: activeLongWorkspaceIndex,
    selection: activeLongSelection,
    fileContext: activeLongFileContext,
    activeRoot: activeLongAgentRoot,
    activeAgentProfile: activeLongAgentProfile,
    activeRuntimeContext: activeLongRuntimeContext,
    sendPreflightPending: longSendPreflightPending,
    agentLoadError: longAgentLoadError
  },
  runtime: {
    conversationKey: longConversationKey,
    conversationForKey,
    synchronizeSessionModelSelection: synchronizeSessionAgentModelSelection,
    synchronizeRunPreferences: synchronizeAgentRunPreferences
  },
  workspace: {
    ensureAgentSettingsLoaded: ensureLongAgentSettingsLoaded,
    saveActiveEditorChanges: saveActiveLongEditorChanges,
    refreshActiveWorkspace: refreshActiveLongWorkspace,
    captureForeshadowingFocus: () =>
      longWorkspaceEditor.value?.captureForeshadowingFocus() ?? {
        threadId: null,
        beatId: null
      },
    api: resolveLongWorkspaceApi
  },
  catalog: {
    indexSnapshot: catalogSnapshot,
    documentsForProfile: longCatalogContextDocuments,
    ensureDocumentsLoaded: ensureCatalogDocumentsLoaded,
    hydratedSnapshot: hydratedCatalogSnapshot,
    buildAttachments: buildLongLibraryAttachmentsForProfile,
    filterReadableAttachments: filterLongReadableAttachmentsForProfile
  },
  settings: {
    permissionMode: () => generalSettings.value.permissionMode,
    updatePermissionMode
  },
  commands: {
    stopGeneration: stopLongGenerationCommand
  },
  edits: {
    acceptingWorkspaceIds: acceptingAgentEditWorkspaceIds,
    hasQueued: () => proposalEditQueueBridge.hasQueued(),
    resumeRecovered: (conversations) =>
      resumeRecoveredAutomaticAgentEditsIfNeeded(conversations)
  },
  showConversation: featureHost.showConversation,
  notifications: uiMessage
});
const hasDesktopRuntime = computed(() => Boolean(deepwriteApi()));
const {
  activeConversation,
  conversationContext: writingConversationContext,
  dispose: disposeShortConversation,
  newConversation: newShortConversation,
  selectAgentTeamMode,
  selectApprovalMode,
  selectConversation,
  selectModel,
  selectTemperature,
  selectThinking,
  sendMessage,
  stopGeneration,
  updateDraft: updateComposerDraft,
  useSuggestion
} = useShortConversationCoordinator({
  runtime: {
    conversationForKey,
    synchronizeSessionModelSelection: synchronizeSessionAgentModelSelection,
    synchronizeRunPreferences: synchronizeAgentRunPreferences
  },
  resource: {
    selectedResourceId,
    activeCreationResourceId,
    activeAgentDocument,
    activePromptDocument,
    liveWorkspaceDocuments,
    snapshotLiveWorkspaceDocuments,
    pendingEditorReferences,
    leftCollapsed,
    rightCollapsed,
    clearEditorSelectionReferences,
    async flushBookDrafts(id) {
      await drainEditorSaves();
      for (const doc of documents.value.filter((d) => d.workspaceId === id)) {
        if (!editorDrafts.value[doc.id]?.dirty) continue;
        cancelEditorAutoSave(doc.id);
        const draft = editorDrafts.value[doc.id]!;
        await persistEditorDocument(
          { id: doc.id, title: draft.title, content: draft.content },
          false
        );
        if (editorDrafts.value[doc.id]?.dirty) return false;
      }
      return true;
    },
    contextDocuments: shortCatalogContextDocuments,
    ensureDocumentsLoaded: ensureCatalogDocumentsLoaded,
    hydratedCatalogSnapshot
  },
  catalog: {
    snapshot: catalogSnapshot,
    findBook: catalogBook
  },
  profiles: {
    workspaceAgents: workspaceAgentSettings,
    libraryAgents: libraryAgentSettings
  },
  edits: {
    acceptingDocumentIds: acceptingAgentEditDocumentIds,
    acceptingWorkspaceIds: acceptingAgentEditWorkspaceIds,
    hasQueued: () => proposalEditQueueBridge.hasQueued(),
    schedule: (predicate) => scheduleQueuedAgentEdits(predicate),
    resumeRecovered: (conversations) =>
      resumeRecoveredAutomaticAgentEditsIfNeeded(conversations)
  },
  settings: {
    permissionMode: () => generalSettings.value.permissionMode,
    updatePermissionMode
  },
  runtimeAvailable: () => hasDesktopRuntime.value,
  showConversation: featureHost.showConversation,
  notifications: uiMessage
});
const shortAgentActivityResourceId = computed(
  () =>
    resourceTreeLookup.value.resourceIdByDocumentId.get(
      activeAgentDocument.value.id
    ) ??
    (activeCreationResourceId.value || selectedResourceId.value)
);
const longAgentActivityResourceId = computed(() => {
  const bookId = activeLongBookId.value;
  const index = activeLongWorkspaceIndex.value;
  const selection = activeLongSelection.value;
  if (bookId && index && selection) {
    const preferred = preferredLongResourceIdForSelection(
      bookId,
      index,
      selection
    );
    if (preferred && resourceTreeLookup.value.nodeById.has(preferred)) {
      return preferred;
    }
  }
  return selectedResourceId.value;
});
const currentAgentActivityView = useCurrentAgentActivityView({
  activeFeature,
  shortResourceId: shortAgentActivityResourceId,
  longResourceId: longAgentActivityResourceId,
  shortConversation: activeConversation,
  shortContext: writingConversationContext,
  longConversation: activeLongConversation,
  longProfile: activeLongAgentProfile,
  longBook: activeLongBookSummary,
  longSelection: activeLongSelection,
  longRoot: activeLongAgentRoot
});
const activityContext = computed(() => ({
  documents: documents.value,
  resourceTree: resourceTreeLookup.value,
  workspaceAgents: workspaceAgentSettings.value,
  longAgents: longAgentSettings.value,
  libraryAgents: libraryAgentSettings.value,
  longBooks: longBooks.value
}));
const agentActivity = useAgentActivityCoordinator({
  controllers: conversationControllers,
  scopesByKey: conversationScopesByKey,
  registryRevision: controllerRegistryRevision,
  currentView: currentAgentActivityView,
  resolveDescriptor: (conversationKey) =>
    resolveAgentActivityDescriptor(conversationKey, activityContext.value),
  async navigate(item) {
    const node = resolveAgentActivityNavigationNode(
      item,
      activityContext.value
    );
    if (!node) return "missing";
    leftSidebar.value?.preferCenteredReveal();
    const selection = node.longWorkspaceSelection;
    const openCard =
      selection?.key.startsWith("chapter:") &&
      (item.chapterCardView === "card" ||
        parseLongAgentActivityKey(item.conversationKey)?.root ===
          "plot_design");
    await selectResource(
      openCard && selection
        ? {
            ...node,
            longWorkspaceSelection: { ...selection, preferredRole: "card" }
          }
        : node
    );
    const navigated =
      selectedResourceId.value === node.id ||
      (item.chapterCardId !== undefined &&
        activeLongSelection.value?.chapterCardId === item.chapterCardId);
    if (navigated) await leftSidebar.value?.revealSelection();
    else leftSidebar.value?.preferCenteredReveal(false);
    return navigated ? "navigated" : "blocked";
  },
  notifications: uiMessage
});
provide(AGENT_ACTIVITY_CONTEXT_KEY, agentActivity.context);
provide(OFFICIAL_MODEL_REFRESH_CONTEXT_KEY, {
  refreshing: computed(
    () =>
      settingsStore.modelSaving ||
      settingsStore.siteOfficialModelsSaving ||
      settingsStore.siteOfficialModelsRefreshing
  ),
  announcements: computed(() => settingsStore.modelAlertMessages),
  refresh: refreshSiteOfficialModelCatalog
});
function openAntigravitySettings() {
  void featureHost.openSettings({
    category: "external-providers",
    tab: "antigravity"
  });
}
provide(OFFICIAL_AGENT_OPEN_SETTINGS_KEY, () => {
  void featureHost.openSettings({
    category: "site-official-models",
    tab: "agent"
  });
});
const floatingDocuments = useFloatingDocuments();
provide(FLOATING_DOCUMENTS_PORT, floatingDocuments.port);
const floatingCatalogHost: FloatingCatalogHostPort = {
  getDocument: (documentId) => documentById.value.get(documentId),
  getDraft: (documentId) => editorDrafts.value[documentId],
  isSaving: (documentId) =>
    savingDocumentIds.value.has(documentId) ||
    manualSavingDocumentIds.value.has(documentId),
  isLocked: (document) =>
    acceptingAgentEditDocumentIds.value.has(document.id) ||
    (document.workspaceId !== undefined &&
      acceptingAgentEditWorkspaceIds.value.has(document.workspaceId)),
  ensureLoaded: (document) => ensureCatalogDocumentLoaded(document),
  onLiveChange: (payload) => handleLiveDocumentChange(payload),
  onCompositionChange: (change) => setEditorComposing(change),
  async saveNow(payload) {
    applyDocument(payload);
    await drainEditorSaves();
  },
  drainSaves: drainEditorSaves,
  discardDraft(documentId) {
    cancelEditorAutoSave(documentId);
    const next = { ...editorDrafts.value };
    delete next[documentId];
    editorDrafts.value = next;
    if (saveConflict.value?.documentId === documentId) keepSaveConflictDraft();
  },
  isConflicted: (documentId) => saveConflict.value?.documentId === documentId,
  flushAutoSave: (documentId) => flushEditorAutoSave(documentId)
};
const floatingLongHost: FloatingLongHostPort = {
  isBookLocked: (bookId) =>
    activeLongBookId.value === bookId && longEditorLocked.value,
  async onDocumentSaved(result) {
    if (activeLongBookId.value === result.bookId) {
      await handleLongDocumentSaved(result);
    } else {
      longBooks.value = replaceLongBookSummary(longBooks.value, result.summary);
    }
  }
};
const floatingMysteryHost: FloatingMysteryHostPort = {
  isBookLocked: (bookId) =>
    mysteryBridge.activeBookId.value === bookId &&
    mysteryBridge.openLoading.value,
  onDocumentSaved: (bookId, summary) =>
    mysteryBridge.handleDocumentSaved(bookId, summary)
};
watch(
  () => [catalogProjection.value, documentById.value] as const,
  ([projection, docsById]) => {
    if (!projection) return;
    floatingDocuments.closeWhere(
      (win) =>
        win.source.kind === "catalog" && !docsById.has(win.source.documentId)
    );
  }
);
watch(longBooks, (nextBooks, previousBooks) => {
  if (!previousBooks?.length) return;
  const nextIds = new Set(nextBooks.map((book) => book.id));
  const removedIds = new Set(
    previousBooks.map((book) => book.id).filter((id) => !nextIds.has(id))
  );
  if (removedIds.size === 0) return;
  floatingDocuments.closeWhere(
    (win) => win.source.kind === "long" && removedIds.has(win.source.bookId)
  );
});
watch(mysteryBridge.books, (nextBooks, previousBooks) => {
  if (!previousBooks?.length) return;
  const nextIds = new Set(nextBooks.map((book) => book.id));
  const removedIds = new Set(
    previousBooks.map((book) => book.id).filter((id) => !nextIds.has(id))
  );
  if (removedIds.size === 0) return;
  floatingDocuments.closeWhere(
    (win) => win.source.kind === "mystery" && removedIds.has(win.source.bookId)
  );
});
watch(mysteryBridge.activeBook, (book) => {
  if (!book) return;
  floatingDocuments.closeWhere(
    (win) =>
      win.source.kind === "mystery" &&
      win.source.bookId === book.id &&
      !mysteryDocumentExistsInManifest(book, win.source.target)
  );
});
const catalogManuscriptFormatting = useCatalogManuscriptFormatting({
  documents,
  drafts: editorDrafts,
  ensureLoaded: async (documentIds) =>
    catalogDocumentLoader.ensureLoaded(documentIds),
  isWriteBlocked: (targets) =>
    saveConflict.value !== null ||
    savingDocumentIds.value.size > 0 ||
    targets.some(
      (document) =>
        document.readOnly ||
        acceptingAgentEditDocumentIds.value.has(document.id) ||
        (document.workspaceId !== undefined &&
          acceptingAgentEditWorkspaceIds.value.has(document.workspaceId))
    ),
  stage: stageEditorDrafts,
  scheduleAutoSave: scheduleEditorAutoSave
});
async function searchEditorEntries(query: string) {
  return searchLocalEditorEntries(
    editorEntrySearchSources(
      snapshotLiveWorkspaceDocuments(),
      activeBaseDocument.value
    ),
    query
  );
}
const writingEditorViewModel = computed(() => ({
  resourceId: selectedResourceId.value,
  locateReference: editorReferenceNavigation.value,
  locked: editorLocked.value,
  lockedLabel: editorLockedLabel.value,
  saving: editorSaving.value,
  manualSaving: manualSavingDocumentIds.value.has(activeBaseDocument.value.id),
  formatAllPending: catalogManuscriptFormatting.pending.value,
  autoSaveEnabled: editorAutoSaveEnabled.value,
  defaultViewMode: generalSettings.value.defaultTextViewMode,
  boundToCurrentBook: activeLibraryBoundToBook.value,
  sectionTabs: activeEditorSectionTabs.value,
  activeSectionId: activeEditorSectionId.value,
  sectionTabsLabel: editorSectionTabsLabel.value,
  canCreateSection: canCreateEditorSection.value,
  createSectionLabel: editorCreateSectionLabel.value,
  showDeleteSection: showEditorDeleteSection.value,
  canDeleteSection: canDeleteEditorSection.value,
  deleteSectionLabel: editorDeleteSectionLabel.value,
  searchEntries: searchEditorEntries
}));
function prepareLibraryProjectsForDuplicate(
  libraryIds: ReadonlySet<string>,
  operation: "duplicate" | "export" = "duplicate"
): Promise<boolean> {
  return prepareLibraryProjects(
    { documents, editorDrafts, saveConflict },
    { drainEditorSaves, cancelEditorAutoSave, persistEditorDocument },
    libraryIds,
    operation
  );
}

function selectEditorSection(sectionId: string): void {
  if (editorShowsCharacterItemTabs.value) {
    void selectCharacterItemTab(sectionId);
    return;
  }
  void selectExpertSection(sectionId);
}

function createEditorSection(): void {
  if (editorShowsCharacterItemTabs.value) {
    addCharacterItemFromEditor();
    return;
  }
  void addExpertSectionFromEditor();
}

function deleteEditorSection(): void {
  if (editorShowsCharacterItemTabs.value) {
    deleteCharacterItemFromEditor();
    return;
  }
  removeExpertSectionFromEditor();
}
function closeShortStructureDialog(): void {
  if (!catalogMutationPending.value) closePlotStructureDialog();
}
function disposeLibraryConversation(
  domain: "material" | "skill",
  libraryId: string
): void {
  const key = `library:${domain}:${libraryId}`;
  conversationStore.removeController(key);
  removeAgentRunPreferences(key);
}
async function refreshImportedCatalog(): Promise<void> {
  await featureHost.loadWorkspaceDirectory();
  await loadCatalogSnapshot();
}
async function handleResourceAction(
  payload: ResourceSectionActionPayload
): Promise<void> {
  if (
    payload.domain === "creation" &&
    (payload.action === "choose-open-book" ||
      payload.action === "choose-import-book")
  ) {
    if (!deepwriteApi()) {
      uiMessage.warning(t("browserPreviewsCannotOpenLocalWorksUseTheDesktop"));
      return;
    }
    bookTransferDialogMode.value =
      payload.action === "choose-open-book" ? "open" : "import";
    return;
  }

  if (
    payload.domain === "creation" &&
    payload.action === "refresh-long-books"
  ) {
    if (!resolveLongWorkspaceApi()) {
      uiMessage.warning(
        t("browserPreviewsCannotRefreshLocalNovelsUseTheDesktop")
      );
      return;
    }
    await loadLongBookList({ notify: true, force: true });
    if (!longCatalogLoadError.value) {
      uiMessage.success(t("novelListRefreshed"));
    }
    return;
  }

  if (payload.domain === "creation" && payload.action === "open-long-book") {
    await openExistingLongBook();
    return;
  }

  if (payload.domain === "creation" && payload.action === "import-book-share") {
    await bookShareImport.chooseImportPackage();
    return;
  }

  if (
    payload.domain === "creation" &&
    payload.action === "import-continuation-long-book"
  ) {
    await chooseContinuationImportSource();
    return;
  }

  if (
    payload.domain === "creation" &&
    payload.action === "import-portable-long-book"
  ) {
    await importPortableLongBook();
    return;
  }

  if (
    payload.domain === "creation" &&
    (payload.action === "create" || payload.action === "create-from-template")
  ) {
    openCreateBookDialog(payload.action === "create-from-template");
    return;
  }

  if (
    (payload.action === "create" || payload.action === "create-entry") &&
    (payload.domain === "material" || payload.domain === "skill")
  ) {
    openLibraryCreation(payload.domain, payload.action === "create-entry");
    return;
  }

  if (
    payload.action === "create-group" &&
    (payload.domain === "material" || payload.domain === "skill")
  ) {
    if (!deepwriteApi()) {
      uiMessage.warning(
        t("browserPreviewsCannotCreateLocalGroupsUseTheDesktop")
      );
      return;
    }
    libraryGroupDialog.value = { domain: payload.domain };
    return;
  }

  if (
    payload.action === "import-library-package" &&
    (payload.domain === "material" || payload.domain === "skill")
  ) {
    libraryPackage.openImport(payload.domain);
    return;
  }

  if (payload.action === "import-external-library") {
    if (payload.domain !== "creation")
      externalLibraryImport.open(payload.domain);
    return;
  }

  if (payload.action === "import") {
    const { openCatalogProjectAction } =
      await import("./composables/catalogProjectActions");
    await openCatalogProjectAction(
      payload.domain === "creation" ? "book" : payload.domain,
      {
        api: deepwriteApi(),
        pending: catalogMutationPending,
        refresh: refreshImportedCatalog,
        select: async (opened) => {
          const targetResourceId =
            opened.domain === "book"
              ? resolvePreferredBookResourceId(
                  catalogProjection.value ?? undefined,
                  opened.id
                )
              : documents.value.find(
                  (document) => document.libraryId === opened.id
                )?.id;
          if (targetResourceId) {
            const targetNode = findResourceNodeIn(
              resourceTreeSections.value,
              targetResourceId
            );
            if (targetNode) await selectResource(targetNode);
          }
        }
      }
    );
    return;
  }

  uiMessage.info(t("thisResourceActionIsTemporarilyUnavailable"));
}

function handleBookTransferSelect(action: BookTransferAction): void {
  bookTransferDialogMode.value = null;
  void handleResourceAction({
    domain: "creation",
    action: action === "open-book" ? "import" : action
  });
}

function findCatalogLibrary(domain: "material" | "skill", libraryId: string) {
  return domain === "material"
    ? catalogSnapshot.value?.materials.find(
        (library) => library.id === libraryId
      )
    : catalogSnapshot.value?.skills.find((library) => library.id === libraryId);
}

function advanceLibraryDraftProjectRevision(
  domain: "material" | "skill",
  libraryId: string,
  expectedProjectRevision: number | undefined
): void {
  const projectRevision = findCatalogLibrary(
    domain,
    libraryId
  )?.projectRevision;
  if (
    projectRevision === undefined ||
    expectedProjectRevision === undefined ||
    projectRevision !== expectedProjectRevision
  ) {
    return;
  }
  const documentIds = new Set(
    documents.value
      .filter(
        (document) =>
          document.domain === domain && document.libraryId === libraryId
      )
      .map((document) => document.id)
  );
  editorDrafts.value = Object.fromEntries(
    Object.entries(editorDrafts.value).map(([documentId, draft]) => [
      documentId,
      documentIds.has(documentId) && draft.dirty
        ? {
            ...draft,
            recoveryUpdatedAt: nextDraftRecoveryTimestamp(),
            baseProjectRevision: projectRevision
          }
        : draft
    ])
  );
}

function applyDefaultApprovalMode(permissionMode: GeneralPermissionMode): void {
  conversationRuntimeRegistry.applyDefaultApprovalMode(permissionMode);
}

/** Automatic saving starts with the cards the user would otherwise click. */
function adoptAutomaticApproval(): void {
  const visible = activeLongBookId.value
    ? activeLongConversation.value
    : (mysteryBridge.activeConversation.value ?? activeConversation.value);
  for (const conversation of allConversations()) {
    if (conversation !== visible && !conversation.isBusy.value) continue;
    const run = conversation.adoptAutomaticApproval();
    if (!run) continue;
    void longWorkspaceProposals.adoptAutomaticApproval(run);
    void mysteryBridge.adoptAutomaticApproval(run);
  }
  resumeRecoveredAutomaticAgentEditsIfNeeded();
}

function stageEditorDrafts(
  payloads: readonly {
    id: string;
    title: string;
    content: string;
  }[]
): void {
  const persistedById = documentById.value;
  const nextDrafts = { ...editorDrafts.value };
  for (const payload of payloads) {
    const persisted = persistedById.get(payload.id);
    const existingDraft = nextDrafts[payload.id];
    nextDrafts[payload.id] = {
      title: payload.title,
      content: payload.content,
      dirty: true,
      recoveryUpdatedAt: nextDraftRecoveryTimestamp(),
      ...(existingDraft?.baseRevision
        ? { baseRevision: existingDraft.baseRevision }
        : persisted
          ? {
              baseRevision: createShortWorkspaceContentRevision(
                persisted.content
              )
            }
          : {}),
      ...(existingDraft?.baseProjectRevision !== undefined
        ? { baseProjectRevision: existingDraft.baseProjectRevision }
        : persisted?.catalogProjectRevision === undefined
          ? {}
          : { baseProjectRevision: persisted.catalogProjectRevision })
    };
  }
  editorDrafts.value = nextDrafts;
}

function stageEditorDraft(payload: {
  id: string;
  title: string;
  content: string;
}): void {
  stageEditorDrafts([payload]);
}

function handleLiveDocumentChange(rawPayload: {
  id: string;
  title: string;
  content: string;
}): void {
  stageEditorDraft(rawPayload);
  scheduleEditorAutoSave(rawPayload.id);
}

async function handleFormatAllBodies(done: () => void): Promise<void> {
  try {
    const document = activeDocument.value;
    if (
      !document.workspaceId ||
      document.draftFileKind !== "body" ||
      (document.workspaceType !== "short" &&
        document.workspaceType !== "script")
    )
      return;
    await catalogManuscriptFormatting.formatAll(
      document.workspaceId,
      document.workspaceType,
      generalSettings.value.bodyTextFormats[document.workspaceType]
    );
  } finally {
    done();
  }
}

const approvalNavigation = useLazyApprovalNavigationCoordinator({
  context: {
    catalog: {
      documents: () => documents.value,
      documentById: (documentId) => documentById.value.get(documentId),
      draftDirectoryForWorkspace: (workspaceId) =>
        catalogProjection.value?.draftDirectories.find(
          (candidate) => candidate.workspaceId === workspaceId
        ),
      draftFileDocument,
      refresh: loadCatalogSnapshot
    },
    resources: {
      resourceIdForDocumentId,
      node: resourceNode,
      libraryNode: (libraryId) =>
        findResourceNodeWhere(
          (node) =>
            node.catalogNodeType === "library" && node.libraryId === libraryId
        ),
      draftSectionResourceId: resolveDraftSectionResourceId,
      select: selectResource,
      selectedResourceId: () => selectedResourceId.value,
      documentForResourceId,
      preferredLongResourceId: preferredLongResourceIdForSelection,
      longNavigationResourceId: longNavigationNodeId,
      longBookResourceId,
      setSelectedResourceId: (resourceId) => {
        selectedResourceId.value = resourceId;
      }
    },
    longWorkspace: {
      activeBookId: () => activeLongBookId.value,
      activeBookSummary: () => activeLongBookSummary.value,
      workspaceIndex: () => activeLongWorkspaceIndex.value,
      editor: () => longWorkspaceEditor.value,
      saveEditorBeforeLeaving: saveActiveLongEditorBeforeLeaving,
      saveActiveEditorChanges: saveActiveLongEditorChanges,
      async openBook(bookId) {
        await openLongBook(bookId);
      },
      refresh: refreshActiveLongWorkspace,
      selectFile: selectLongWorkspaceFile,
      async resolveNavigation(target, summary, index) {
        const { resolveLongApprovalNavigation } =
          await import("./utils/approvalNavigation");
        return resolveLongApprovalNavigation(target, summary, index);
      }
    },
    view: {
      selectExpertSection(directoryId, sectionId) {
        selectedExpertSectionIds.value = {
          ...selectedExpertSectionIds.value,
          [directoryId]: sectionId
        };
      },
      selectDraftFile(directoryId, fileKind) {
        selectedDraftFileKinds.value = {
          ...selectedDraftFileKinds.value,
          [directoryId]: fileKind
        };
      },
      showConversation: featureHost.showConversation,
      expandRightPane() {
        revealTextPane();
      },
      afterUpdate: nextTick,
      info: (message) => uiMessage.info(message)
    }
  },
  notifications: uiMessage
});

const navigateToApprovalTarget = approvalNavigation.navigateToTarget;
const graphs = useWorkGraphStore();
provide(graphStoreKey, graphs);
const activeWorkGraphTarget = computed(() =>
  resolveWorkGraphQuickTarget({
    activeFeature: activeFeature.value,
    longBookId: activeLongBookId.value ?? undefined,
    longSelection: activeLongSelection.value,
    document: activeDocument.value
  })
);
const isSameWorkGraphBook = (
  left: { projectType: string; projectId: string } | null | undefined,
  right: { projectType: string; projectId: string }
): boolean =>
  Boolean(
    left &&
    left.projectId === right.projectId &&
    left.projectType === right.projectType
  );
const workGraphQuickAvailable = computed(() =>
  Boolean(activeWorkGraphTarget.value)
);
const workGraphQuickOpen = computed(() => {
  const target = activeWorkGraphTarget.value;
  if (!target) return false;
  if (
    graphs.standaloneOpen &&
    (!graphs.book || isSameWorkGraphBook(graphs.book, target.book))
  ) {
    return true;
  }
  return isSameWorkGraphBook(graphs.floatingGraph?.book, target.book);
});

function toggleWorkGraph(mode: WorkGraphOpenMode = "docked"): void {
  const target = activeWorkGraphTarget.value;
  if (!target) return;
  const dockedOpen =
    graphs.standaloneOpen &&
    (!graphs.book || isSameWorkGraphBook(graphs.book, target.book));
  const floatingOpen = isSameWorkGraphBook(
    graphs.floatingGraph?.book,
    target.book
  );
  if (mode === "floating") {
    if (floatingOpen) {
      graphs.closeFloating();
      return;
    }
    if (dockedOpen) {
      graphs.openFloating();
      return;
    }
    void graphs.openFloatingGraph(target.book, target.options);
    return;
  }
  if (dockedOpen) {
    graphs.closeStandalone();
    return;
  }
  if (floatingOpen) {
    graphs.closeFloating();
    return;
  }
  void graphs.openGraphWorkspace(target.book, target.options);
}
provide(graphQuickEntryKey, {
  available: workGraphQuickAvailable,
  open: workGraphQuickOpen,
  toggle: toggleWorkGraph
});
provide(sidebarControlKey, sidebar);
provide(workspacePaneLayoutControlKey, {
  layout: computed(() => generalSettings.value.workspacePaneLayout),
  setLayout: updateWorkspacePaneLayout
});
const WorkGraphWorkspace = defineAsyncComponent(
  () => import("./components/work-graphs/WorkGraphWorkspace.vue")
);
const FloatingWorkGraphWindow = defineAsyncComponent(
  () => import("./components/work-graphs/FloatingWorkGraphWindow.vue")
);
watch(
  () => graphs.standaloneOpen,
  (open) => {
    if (open) revealTextPane();
  }
);
watch([activeFeature, selectedResourceId], () => {
  if (graphs.standaloneOpen) graphs.closeStandalone();
});
watch(
  () =>
    [
      activeFeature.value,
      activeLongBookId.value,
      activeDocument.value.workspaceId,
      activeDocument.value.workspaceType
    ] as const,
  ([feature, longId, id, type]) => {
    if (!deepwriteApi()?.workGraphs) return;
    if (feature === "long-workspace" && longId)
      void graphs
        .refreshCounts({ projectType: "long", projectId: longId })
        .catch(graphs.report);
    else if (
      feature === "conversation" &&
      id &&
      (type === "short" || type === "script")
    )
      void graphs
        .refreshCounts({ projectType: type, projectId: id })
        .catch(graphs.report);
  },
  { immediate: true }
);
provide(graphTreeKey, async (node, kind) => {
  const projectType = node.workspaceType;
  if (
    projectType !== "long" &&
    projectType !== "short" &&
    projectType !== "script"
  )
    return;
  const projectId =
    node.longBookId ??
    (node.catalogNodeType === "book"
      ? node.id
      : documentForResourceId(node.id)?.workspaceId);
  if (!projectId) return;
  if (
    projectType === "long"
      ? activeLongBookId.value !== projectId
      : activeLongBookId.value || activeDocument.value.workspaceId !== projectId
  ) {
    const target =
      node.catalogNodeType === "book"
        ? findResourceNodeWhere(
            (candidate) =>
              candidate.catalogNodeType === "document" &&
              documentForResourceId(candidate.id)?.workspaceId === projectId
          )
        : node;
    if (target) await selectResource(target);
    await nextTick();
  }
  revealTextPane();
  const locateEntityId =
    node.characterItemId ??
    (node.longTreeItem?.kind === "character"
      ? node.longTreeItem.id
      : undefined);
  await graphs.openGraphWorkspace(
    { projectType, projectId },
    {
      ...(kind ? { kind } : {}),
      ...(locateEntityId ? { locateEntityId, locateLabel: node.label } : {})
    }
  );
});
const workGraphAgentRunning = computed(() => {
  const target = graphs.book ?? activeWorkGraphTarget.value?.book;
  if (!target) return false;
  if (target.projectType === "long") {
    return Boolean(
      activeLongBookId.value === target.projectId &&
      activeLongConversation.value?.activeRunId.value
    );
  }
  return Boolean(
    activeDocument.value.workspaceId === target.projectId &&
    activeConversation.value.activeRunId.value
  );
});
provide(graphAgentRunningKey, workGraphAgentRunning);
provide(graphRebuildKey, async (book, prompt) => {
  if (book.projectType === "long") {
    if (
      activeLongBookId.value !== book.projectId ||
      !activeLongConversation.value ||
      activeLongConversation.value.activeRunId.value ||
      activeLongConversation.value.draft.value.trim()
    )
      return false;
    updateLongComposerDraft(prompt);
    await sendLongMessage();
  } else {
    if (
      activeDocument.value.workspaceId !== book.projectId ||
      activeConversation.value.activeRunId.value ||
      activeConversation.value.draft.value.trim()
    )
      return false;
    updateComposerDraft(prompt);
    await sendMessage();
  }
  return true;
});
provide(graphJumpKey, async (book, source, state) => {
  const { entityId: id, entityKind: kind } = source;
  const workspaceId = book.projectId;
  let ok: boolean;
  if (book.projectType === "long") {
    if (activeLongBookId.value !== workspaceId) {
      const node = resourceNode(longBookResourceId(workspaceId));
      if (!node) return false;
      await selectResource(node);
    }
    const index = activeLongWorkspaceIndex.value;
    const category = index?.worldbuilding.find(
      (c) => c.format === "list" && c.items.some((item) => item.id === id)
    );
    if (kind === "long_worldbuilding_item" && !category) return false;
    ok = await navigateToApprovalTarget({
      kind: "long",
      bookId: workspaceId,
      candidates:
        kind === "long_character"
          ? [{ kind: "character", characterId: id }]
          : kind === "long_worldbuilding_category"
            ? [{ kind: "worldbuilding", categoryId: id }]
            : kind === "long_worldbuilding_item" && category
              ? [{ kind: "worldbuilding", categoryId: category.id, itemId: id }]
              : [
                  { kind: "file", fileId: id },
                  {
                    kind: "chapter-card",
                    chapterCardId: id,
                    view: state ? "continuity" : "draft"
                  }
                ]
    });
  } else if (kind === "catalog_character")
    ok = await navigateToApprovalTarget({
      kind: "character-item",
      workspaceId,
      itemId: id
    });
  else if (kind === "catalog_draft_section")
    ok = await navigateToApprovalTarget({
      kind: "draft-section",
      workspaceId,
      sectionId: id,
      fileKind: state ? "character-state" : "body"
    });
  else {
    const document = liveWorkspaceDocuments.value.find(
      (d) =>
        d.workspaceId === workspaceId &&
        (d.id === id || d.catalogDocumentId === id)
    );
    ok = await navigateToApprovalTarget({
      kind: "document",
      workspaceId,
      documentId: document?.id ?? id
    });
  }
  if (ok) graphs.closeStandalone();
  return ok;
});

const decompositionWorkspace = createDecompositionWorkspaceBridge({
  loadCatalog: loadCatalogSnapshot,
  loadBooks: () => loadLongBookList({ force: true }),
  refreshBook: refreshLongWorkspaceAfterBackgroundWrite,
  activeBookId: activeLongBookId,
  navigate: navigateToApprovalTarget,
  find: findResourceNodeWhere,
  select: selectResource,
  documentForResourceId,
  unavailable: () => uiMessage.warning(t("theTargetEntryNoLongerExists"))
});

async function prepareEditorEntrySearch(): Promise<void> {
  await ensureCatalogDocumentsLoaded(
    editorEntrySearchDocuments(
      liveWorkspaceDocuments.value,
      activeDocument.value
    )
  );
}

const disposeLazyApprovalNavigationCoordinator = approvalNavigation.dispose;
async function locateAcceptedEditProposal(input: {
  runId: string;
  proposalId: string;
}): Promise<void> {
  const conversation = isLongWorkspaceActive.value
    ? activeLongConversation.value
    : isMysteryWorkspaceActive.value
      ? mysteryBridge.activeConversation.value
      : activeConversation.value;
  const proposal = conversation?.getEditProposal(input.runId, input.proposalId);
  if (!proposal || proposal.status !== "accepted") return;
  if (proposal.manualRevisionExperienceTarget) {
    manualUi.openHistory(proposal.manualRevisionExperienceTarget, {
      initialTab: "experience"
    });
    return;
  }
  const { resolveAgentEditApprovalTarget } =
    await import("./utils/approvalNavigation");
  if (
    !(await navigateToApprovalTarget(resolveAgentEditApprovalTarget(proposal)))
  ) {
    uiMessage.warning(t("theTargetFileOrItsParentEntryNoLonger"));
  }
}

useExternalControlBridge(
  mysteryBridge.externalControlPorts({
    open: openExternalTarget,
    settingsStore,
    isLong: () => isLongWorkspaceActive.value,
    isMystery: () => isMysteryWorkspaceActive.value,
    activeLongConversation: () => activeLongConversation.value,
    activeShortConversation: () => activeConversation.value,
    activeLongAgentId: () => activeLongAgentProfile.value?.id,
    longContextReady: () => activeLongWorkspaceContextReady.value,
    sendLong: sendLongMessage,
    sendShort: sendMessage,
    conversationsRestored: conversationRuntimeRegistry.drain,
    longEditorHasUnsavedChanges: (bookId) =>
      activeLongBookId.value === bookId &&
      Boolean(longWorkspaceEditor.value?.hasUnsavedEdits())
  })
);

function setAgentEditDocumentAccepting(
  documentId: string,
  accepting: boolean
): void {
  const next = new Set(acceptingAgentEditDocumentIds.value);
  if (accepting) {
    next.add(documentId);
  } else {
    next.delete(documentId);
  }
  acceptingAgentEditDocumentIds.value = next;
}

function setAgentEditWorkspaceAccepting(
  workspaceId: string,
  accepting: boolean
): void {
  const next = new Set(acceptingAgentEditWorkspaceIds.value);
  if (accepting) {
    next.add(workspaceId);
  } else {
    next.delete(workspaceId);
  }
  acceptingAgentEditWorkspaceIds.value = next;
}

function rememberWorkspaceMutationEvent(eventId: string): boolean {
  if (handledWorkspaceMutationEventIds.has(eventId)) return false;
  handledWorkspaceMutationEventIds.add(eventId);
  while (handledWorkspaceMutationEventIds.size > 2_000) {
    const oldest = handledWorkspaceMutationEventIds.values().next().value as
      string | undefined;
    if (!oldest) break;
    handledWorkspaceMutationEventIds.delete(oldest);
  }
  return true;
}
const {
  resumeRecoveredAutomaticAgentEdits,
  hasQueuedAgentEdits,
  reviewAgentEdit,
  reviewLongAgentEdit,
  discardAgentEdit,
  scheduleQueuedAgentEdits,
  stageManualExperienceProposal,
  stageAgentEditProposal,
  stageWeMediaWorkspaceProposal,
  stageAcademicWorkspaceProposal,
  stageLibraryStructureProposal,
  stageLibraryEditProposal,
  stageLongCharacterEditProposal,
  stageLongDraftEditProposal,
  stageLongPlotDesignEditProposal,
  stageLongWorldbuildingEditProposal,
  drain: drainProposalCoordinator,
  dispose: disposeProposalCoordinator
} = useLazyProposalCoordinator({
  manualUi,
  api: () => deepwriteApi(),
  notifications: uiMessage,
  catalog: {
    snapshot: catalogSnapshot,
    projection: catalogProjection,
    catalogBook,
    findCatalogLibrary,
    loadSnapshot: loadCatalogSnapshot,
    ensureDocumentLoaded: (document) =>
      ensureCatalogDocumentLoaded(document, { notify: false }),
    applyAcceptedDocumentLocally: applyAcceptedAgentDocumentLocally,
    applyCreatedLibraryEntry,
    applySavedLibraryEntry,
    applyUpdatedLibrary: applyUpdatedCatalogLibrary,
    isConflict: isCatalogConflict,
    refreshBookAfterSave: refreshBookAfterSuccessfulDocumentSave
  },
  editor: {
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
  },
  conversations: {
    active: computed(() =>
      isMysteryWorkspaceActive.value && mysteryBridge.activeConversation.value
        ? mysteryBridge.activeConversation.value
        : activeConversation.value
    ),
    activeLong: activeLongConversation,
    byKey: conversations,
    all: allConversations,
    remove: (key, options) => conversationStore.removeController(key, options),
    legacyDraftSectionKeys: legacyDraftSectionConversationKeys,
    forLongProposal: longConversationForProposalEvent
  },
  longWorkspace: {
    activeBookId: activeLongBookId,
    books: longBooks,
    refreshWorkspaceAfterProposal: refreshLongProposalWorkspace,
    saveActiveEditorChanges: saveActiveLongEditorChanges
  },
  navigation: {
    selectedResourceId,
    activeCreationResourceId,
    rightCollapsed
  }
});
proposalEditQueueBridge.hasQueued = hasQueuedAgentEdits;

const navigateToWorkspaceStage = useWorkspaceStageNavigator({
  conversations: allConversations,
  documents: liveWorkspaceDocuments,
  selectedResourceId,
  activeCreationResourceId,
  revealTextPane
});

const startWorkspaceSystemEvents = (): (() => void) =>
  startNativeWorkspaceSystemEvents(systemEventCenter, {
    longBookAnalysis: longBookAnalysisFeature,
    longBookDecomposition: longBookDecompositionFeature,
    refreshDecompositionTarget: decompositionWorkspace.handle,
    shortBookAnalysis: shortBookAnalysisFeature,
    revisionAnalysis: revisionAnalysisFeature,
    subagentAuthoring: subagentAuthoringFeature,
    stageLongPlotDesignEditProposal,
    stageLongWorldbuildingEditProposal,
    stageLongCharacterEditProposal,
    stageLongDraftEditProposal,
    handleLongWorkspaceProposal: (event) =>
      longWorkspaceProposals.handleEvent(event),
    handleMysteryMutationProposal: mysteryBridge.handleMysteryProposalEvent,
    stageManualExperienceProposal,
    stageAgentEditProposal,
    stageWeMediaWorkspaceProposal,
    stageAcademicWorkspaceProposal,
    stageLibraryStructureProposal,
    stageLibraryEditProposal,
    navigateToWorkspaceStage,
    refreshAfterExternalChange: () =>
      mysteryBridge
        .loadAllBooks(true)
        .finally(workspaceLifecycle.requestFocusRefresh),
    refreshManualRevisions: (bookId) => manualUi.refreshBookById(bookId),
    allConversations,
    scheduleQueuedAgentEdits
  });

useWindowSync({
  featureHost,
  chat: chatAssistant,
  syncGeneralSettings,
  sidebar,
  async action(action) {
    switch (action.type) {
      case "prepareSync":
        return prepareDeviceSync();
      case "refreshSync":
        await loadCatalogSnapshot();
        await loadLongBookList();
        settingsStore.invalidate("agentTeams");
        await loadAgentTeamSettings();
        if (activeLongBookId.value)
          await refreshActiveLongWorkspace(activeLongBookId.value);
        break;
      case "openOfficialModels":
        featureHost.openOfficialModelsSettings();
        break;
      case "openImageSettings":
        await featureHost.openSettings({
          category: "custom-models",
          tab: "image"
        });
        break;
      case "openBodyTextSettings":
        await featureHost.openSettings({ category: "body-text" });
        break;
      case "createIdentityBook":
        featureHost.showConversation();
        break;
      case "refreshCatalog":
        await loadCatalogSnapshot();
        break;
      case "openIdentityBook":
        await openIdentityBook(action.value);
        break;
      case "openDecompositionRef":
        await decompositionWorkspace.openRef(action.value);
        break;
      case "openDecompositionTarget":
        await decompositionWorkspace.openTarget(action.value);
        break;
      case "openMaterialGroup":
        await decompositionWorkspace.openGroup(action.value);
        break;
      case "openMaterialEntry":
        await decompositionWorkspace.openEntry(action.value);
        break;
      case "openLongBook":
        await decompositionWorkspace.openLongBook(action.value);
        break;
      case "openMaterialPack":
        await featureHost.openMaterialPack(action.value);
        break;
      case "askChatAssistant":
        openWorkspaceChat(chatAssistant, action.value);
        break;
    }
    return true;
  }
});

const handleGlobalKeydown = useWorkspaceWindowMenus({
  sidebar,
  busy: () => catalogMutationPending.value || longMutationPending.value,
  create: openCreateBookDialog,
  open: () =>
    handleResourceAction({ domain: "creation", action: "choose-open-book" }),
  settings: featureHost.openSettings,
  leftCollapsed: () => leftCollapsed.value,
  toggleLeft: () => {
    leftCollapsed.value = !leftCollapsed.value;
  },
  rightCollapsed: () => rightCollapsed.value,
  toggleRight: () => {
    rightCollapsed.value = !rightCollapsed.value;
  },
  canToggleRight: () => currentView.value === "workspace",
  canToggleWorkGraph: () =>
    currentView.value === "workspace" && workGraphQuickAvailable.value,
  toggleWorkGraph: () => toggleWorkGraph("docked"),
  escape: () => {
    const hadOverlay =
      Boolean(workspaceDialogModule.value) ||
      Boolean(bookBindingsTarget.value) ||
      chatAssistant.visible.value ||
      currentView.value === "settings";
    closeCreateBookDialog();
    bookTransferDialogMode.value = null;
    libraryProjectDialog.value = null;
    libraryGroupDialog.value = null;
    keepSaveConflictDraft();
    closeBookDialog();
    closeShortStructureDialog();
    if (currentView.value === "settings") void featureHost.closeSettings();
    if (!hadOverlay) {
      if (graphs.floatingGraph) graphs.closeFloating();
      else if (graphs.fullscreen) graphs.fullscreen = false;
      else if (graphs.standaloneOpen) graphs.closeStandalone();
    }
  }
});

async function refreshWorkspaceOnWindowFocus(): Promise<void> {
  if (!deepwriteApi()) return;
  const refreshCatalog = async (): Promise<void> => {
    if (await loadCatalogSnapshot()) {
      await retryPendingBookReconciliations({
        catalogAlreadyRefreshed: true
      });
    }
  };
  const tasks: Promise<unknown>[] = [loadAppAlerts(), refreshCatalog()];
  const bookId = activeLongBookId.value;
  if (bookId) {
    tasks.push(
      loadLongBookList({ notify: true }),
      refreshLongWorkspaceOnWindowFocus(bookId)
    );
  } else if (mysteryBridge.activeBookId.value) {
    tasks.push(mysteryBridge.loadBooks());
  }
  const results = await Promise.allSettled(tasks);
  const failure = results.find(
    (result): result is PromiseRejectedResult => result.status === "rejected"
  );
  if (failure) throw failure.reason;
}
watch(
  activeRightPanePreferenceKey,
  (key) => layoutStore.setActiveRightPanePreferenceKey(key),
  {
    flush: "sync",
    immediate: true
  }
);

const workspaceLifecycle = useWorkspaceLifecycleCoordinator({
  windowTarget: window,
  activeFeature,
  desktopAvailable: () => Boolean(deepwriteApi()),
  handleKeydown: handleGlobalKeydown,
  reconcileLayout: reconcilePaneWidths,
  draftRecovery: draftRecoveryPersistence,
  hydrateConversationPreferences,
  loadGeneralSettings,
  startSystemEvents: startWorkspaceSystemEvents,
  startDesktopSideEffects: async () => {
    await Promise.all([loadAppAlerts(), featureHost.loadMarketplaceSession()]);
  },
  loadCatalog: loadCatalogSnapshot,
  ensureFeatureDependencies: featureHost.ensureActiveFeatureDependencies,
  scheduleDirtyDraftAutoSave: scheduleDirtyEditorDraftsForAutoSave,
  loadLongBookList: () => mysteryBridge.loadAllBooks(false),
  refreshOnFocus: refreshWorkspaceOnWindowFocus,
  onDraftRecoveryLoaded: recordRecoveredDraftCount,
  notifyRecoveredDrafts,
  cleanupBeforeDraftRecovery: [
    featureHost.dispose,
    disposeCatalogWorkspaceProjection,
    disposeLazyApprovalNavigationCoordinator,
    disposeShortBookLifecycle,
    disposeLongBookLifecycle,
    disposeShortConversation,
    disposeLongConversation,
    disposeConversationRuntimeRegistry,
    disposeLongProposalRuntime,
    disposeProposalCoordinator,
    disposeLongStructureTransactions,
    disposeShortWorkspaceStructure,
    disposeEditorAutoSave,
    disposeWorkspaceResources,
    disposeCatalogDocumentPersistence,
    () => catalogDocumentLoader.dispose()
  ],
  cleanup: [
    disposeGeneralSettings,
    disposeConversationPersistence,
    () => disposeAnalysisFeatures(),
    decompositionWorkspace.dispose,
    () => subagentAuthoringFeature.dispose(),
    () => floatingDocuments.dispose()
  ],
  onError(error, operation) {
    console.error(`DeepWrite workspace lifecycle ${operation} failed:`, error);
  }
});

onMounted(() => {
  void workspaceLifecycle.start().catch((error: unknown) => {
    console.error("DeepWrite workspace startup failed:", error);
  });
});

onBeforeUnmount(() => {
  disposeLayout();
  disposeLongWorkspaceSession();
  void workspaceLifecycle.dispose();
});
</script>

<template>
  <ManualRevisionHistoryHost :bridge="manualUi" />
  <ToastHost />
  <ConfirmHost />
  <WorkspaceFeatureModules
    v-if="workspaceFeatureModule?.kind === 'settings'"
    :module="workspaceFeatureModule"
    :left-collapsed="leftCollapsed"
    @back="featureHost.closeSettings"
    @choose-workspace-directory="featureHost.chooseWorkspaceDirectory"
    @reset-workspace-directory="featureHost.resetWorkspaceDirectory"
    @update-permission-mode="updatePermissionMode"
    @update-auto-save="updateEditorAutoSave"
    @update-language="updateAppLanguage"
    @update-show-context-usage="updateShowContextUsage"
    @update-text-attachment-max-characters="updateTextAttachmentMaxCharacters"
    @update-context-compaction="updateContextCompaction"
    v-on="generalSwitchEvents"
    @update-use-network-proxy="updateUseNetworkProxy"
    @update-workspace-pane-layout="updateWorkspacePaneLayout"
    @update-default-text-view-mode="updateDefaultTextViewMode"
    @update-body-text-format="updateBodyTextFormat"
    @update-editor-toolbar="updateEditorToolbar"
    @update-more-features="updateMoreFeatures"
    @save-library-agents="saveLibraryAgentSettings"
    @reset-library-agent="resetLibraryAgentSettings"
    @load-model-usage="loadModelUsage"
    @load-models="refreshModelSettings"
    @save-models="saveModelSettings"
    @test-model="testModel"
    @cancel-test-model="cancelModelTest"
    @load-site-official-models="loadSiteOfficialModels"
    @save-site-official-token="saveSiteOfficialToken"
    @clear-site-official-token="clearSiteOfficialToken"
    @refresh-site-official-models="refreshSiteOfficialModels"
    @set-site-official-model-enabled="setSiteOfficialModelEnabled"
    @refresh-free-models="refreshFreeModels"
    @set-free-model-enabled="setFreeModelEnabled"
  />
  <div
    v-else
    ref="desktopShell"
    class="desktop-shell"
    :class="[
      shellClasses,
      {
        'wg-fullscreen': graphs.fullscreen,
        'is-left-collapsed': graphs.fullscreen
      },
      {
        'is-editor-agent-layout':
          generalSettings.workspacePaneLayout === 'editor-agent'
      }
    ]"
    :style="shellStyle"
    data-testid="desktop-shell"
  >
    <LeftSidebar
      v-if="!leftCollapsed"
      ref="leftSidebar"
      :sections="resourceTreeSections"
      :selected-id="selectedResourceId"
      :more-features-settings="generalSettings.moreFeatures"
      :long-book-analysis-running="longBookAnalysisRunning"
      :long-book-decomposition-running="longBookDecompositionRunning"
      :revision-analysis-running="revisionAnalysisRunning"
      :short-book-analysis-running="shortBookAnalysisRunning"
      :library-entry-clipboard-domain="libraryEntryClipboardDomain"
      :active-primary-feature="
        chatAssistant.active.value ? 'chat-assistant' : activePrimaryFeature
      "
      :marketplace-display-name="marketplaceDisplayName"
      :marketplace-signed-in="featureHost.marketplaceSignedIn.value"
      :long-tree-actions-disabled="longBookActionPending"
      @collapse="leftCollapsed = true"
      @create-book="openCreateBookDialog"
      @open-dialog="featureHost.openWorkspaceDialog"
      @open-chat-assistant="openWorkspaceChat(chatAssistant)"
      @open-agent-teams="featureHost.openAgentTeams"
      @open-marketplace="featureHost.openMarketplace"
      @open-agent-team-marketplace="featureHost.openAgentTeamMarketplace"
      @marketplace-session-change="featureHost.applyMarketplaceSession"
      @marketplace-signed-out="featureHost.applyMarketplaceSession"
      @open-cloud-backup="featureHost.openCloudBackup"
      @open-device-sync="featureHost.openDeviceSync"
      @open-rank-radar="featureHost.openRankRadar"
      @open-zhuque-detection="featureHost.openZhuqueDetection"
      @open-dw-preset-workbench="featureHost.openDwPresetWorkbench"
      @open-settings="featureHost.openSettings"
      @select-resource="selectResource"
      @book-action="openBookDialog"
      @export-book="openBookExportDialog"
      @resource-action="handleResourceAction"
      @resource-node-action="handleResourceNodeAction"
      @reorder-creation-tree-node="handleReorderCreationTreeNode"
      @move-library-entry="requestCatalogLibraryEntryMove"
      @long-book-action="handleLongBookAction"
      @create-expert-section="addExpertSection"
      @create-long-draft-section="requestCreateLongDraftSection"
      @long-draft-section-action="handleLongDraftSectionAction"
      @create-long-tree-item="handleCreateLongTreeItem"
      @long-tree-item-action="handleLongTreeItemAction"
      @delete-long-ledger-commit="requestDeleteLongLedgerCommit"
      @remove-expert-section="requestRemoveExpertSection"
      @expert-section-action="moveExpertSection"
      @create-character-item="requestCreateCharacterItem"
      @character-item-action="handleCharacterItemAction"
    />
    <WorkspaceFeatureModules
      v-if="workspaceFeatureModule"
      :module="workspaceFeatureModule"
      :left-collapsed="leftCollapsed"
      @expand-left="leftCollapsed = false"
      @retry-agent-team="loadAgentTeamSettings"
      @create-agent-team="createAgentTeam"
      @rename-agent-team="renameAgentTeam"
      @delete-agent-team="deleteAgentTeam"
      @duplicate-agent-team="duplicateAgentTeam"
      @download-agent-team="downloadAgentTeam"
      @install-agent-team="installAgentTeam"
      @set-agent-team-enabled="setAgentTeamEnabled"
      @save-agent-team="saveAgentTeamSettings"
      @choose-workspace-directory="featureHost.chooseWorkspaceDirectory"
      @reset-workspace-directory="featureHost.resetWorkspaceDirectory"
      @save-models="saveModelSettings"
      @test-model="testModel"
      @cancel-test-model="cancelModelTest"
      @open-official-models="featureHost.openOfficialModelsSettings"
      @refresh-catalog="loadCatalogSnapshot"
      @open-identity-book="openIdentityBook"
      @open-image-settings="
        featureHost.openSettings({ category: 'custom-models', tab: 'image' })
      "
      @open-antigravity-settings="openAntigravitySettings"
      @open-body-text-settings="
        featureHost.openSettings({ category: 'body-text' })
      "
      @create-identity-book="featureHost.showConversation"
      @open-decomposition-ref="decompositionWorkspace.openRef"
      @open-decomposition-target="decompositionWorkspace.openTarget"
      @open-material-group="decompositionWorkspace.openGroup"
      @open-material-entry="decompositionWorkspace.openEntry"
      @open-long-book="decompositionWorkspace.openLongBook"
      @open-material-pack="featureHost.openMaterialPack"
      @ask-chat-assistant="openWorkspaceChat(chatAssistant, $event)"
      @marketplace-session-change="featureHost.applyMarketplaceSession"
      @agent-team-catalog-change="
        settingsStore.markLoaded('agentTeams', $event)
      "
    />

    <LongWorkspaceModule
      v-if="activeFeature === 'long-workspace'"
      :conversation-controller="activeLongConversation"
      :book="activeLongBookSummary"
      :selection="activeLongSelection"
      :workspace-index="activeLongWorkspaceIndex"
      :agent-profile="activeLongAgentProfile"
      :available-skill-references="activeLongSkillReferences"
      :available-material-references="activeLongMaterialReferences"
      :proposal-items="activeLongConversationProposalItems"
      :refresh-status="activeLongWorkspaceRefreshStatus"
      :runtime-available="hasDesktopRuntime"
      :send-context-ready="activeLongWorkspaceContextReady"
      :send-preflight-pending="longSendPreflightPending"
      :editor-locked="longEditorLocked"
      :editor-locked-reason="longEditorLockedReason"
      :loading="longWorkspaceLoading"
      :left-collapsed="leftCollapsed"
      :right-collapsed="rightCollapsed"
      :pane-layout="generalSettings.workspacePaneLayout"
      :default-text-view-mode="generalSettings.defaultTextViewMode"
      :auto-save-enabled="editorAutoSaveEnabled"
      @update:draft="updateLongComposerDraft"
      @editor-port-change="updateLongWorkspaceEditorPort"
      @expand-left="leftCollapsed = false"
      @toggle-left="leftCollapsed = !leftCollapsed"
      @toggle-right="rightCollapsed = !rightCollapsed"
      @collapse-right="rightCollapsed = true"
      @new-conversation="newLongConversation"
      @select-conversation="selectLongConversation"
      @open-antigravity-settings="openAntigravitySettings"
      @open-body-text-settings="
        featureHost.openSettings({ category: 'body-text' })
      "
      @send="sendLongMessage"
      @stop="stopLongGeneration"
      @suggestion="useLongSuggestion"
      @select-model="selectLongModel"
      @select-thinking="selectLongThinking"
      @select-temperature="selectLongTemperature"
      @select-approval="selectLongApprovalMode"
      @select-agent-team-mode="selectLongAgentTeamMode"
      @review-edit="reviewLongAgentEdit"
      @locate-edit-proposal="locateAcceptedEditProposal"
      @approve-long-proposal="approveLongProposal"
      @discard-edit-proposal="discardAgentEdit"
      @reject-long-proposal="rejectLongProposal"
      @retry-long-proposal-preview="retryLongProposalPreview"
      @locate-long-proposal="locateAcceptedLongProposal"
      @retry-workspace-refresh="retryActiveLongWorkspaceRefresh"
      @saved="handleLongDocumentSaved"
      @context-change="handleLongFileContextChange"
      @select-character="selectLongCharacterTab"
      @select-plot-point="selectLongPlotPointTab"
      @select-entry-search-result="
        selectLongEntrySearchResult($event, navigateToApprovalTarget)
      "
      @rename-character="renameLongCharacter"
      @rename-structure-title="renameLongStructureTitle"
      @create-character="openLongCharacterCreate"
      @create-worldbuilding-item="openLongWorldbuildingItemCreate"
      @create-plot-point="openLongPlotPointCreate"
      @create-volume="openLongVolumeCreate"
      @preview-delete-structure="previewActiveLongNavigationStructure"
      @delete-structure="deleteActiveLongNavigationStructure"
      @save-volume-outline="saveLongVolumeOutline"
      @save-plot-point-content="saveLongPlotPointContent"
      @preview-mutation="previewActiveLongStructureMutation"
      @mutation="handleActiveLongStructureMutation"
    />

    <WritingWorkspaceModule
      v-if="activeFeature === 'conversation'"
      :conversation-controller="activeConversation"
      :conversation-context="writingConversationContext"
      :editor="writingEditorViewModel"
      :editor-document="activeDocument"
      :editor-draft-state="activeEditorDraft"
      :right-collapsed="rightCollapsed"
      :pane-layout="generalSettings.workspacePaneLayout"
      @update:draft="updateComposerDraft"
      @new-conversation="featureHost.newConversation"
      @select-conversation="selectConversation"
      @open-antigravity-settings="openAntigravitySettings"
      @open-body-text-settings="
        featureHost.openSettings({ category: 'body-text' })
      "
      @send="sendMessage"
      @stop="stopGeneration"
      @suggestion="useSuggestion"
      @toggle-left="leftCollapsed = !leftCollapsed"
      @toggle-right="rightCollapsed = !rightCollapsed"
      @select-model="selectModel"
      @select-thinking="selectThinking"
      @select-temperature="selectTemperature"
      @select-approval="selectApprovalMode"
      @select-agent-team-mode="selectAgentTeamMode"
      @review-edit="reviewAgentEdit"
      @locate-edit-proposal="locateAcceptedEditProposal"
      @discard-edit-proposal="discardAgentEdit"
      @clear-editor-references="clearEditorSelectionReferences"
      @remove-editor-reference="removeEditorSelectionReference"
      @locate-editor-reference="locateEditorSelectionReference"
      @collapse="rightCollapsed = true"
      @save="applyDocument"
      @live-change="handleLiveDocumentChange"
      @composition-change="setEditorComposing"
      @format-all-bodies="handleFormatAllBodies"
      @insert-selection="insertEditorSelectionReference"
      @select-section="selectEditorSection"
      @create-section="createEditorSection"
      @delete-section="deleteEditorSection"
      @select-draft-file="selectDraftFile"
      @select-entry-search-result="
        selectEditorEntrySearchResult($event, navigateToApprovalTarget)
      "
      @prepare-entry-search="prepareEditorEntrySearch"
    />

    <div
      v-if="!leftCollapsed"
      class="pane-resizer pane-resizer-left"
      role="separator"
      :aria-label="t('resizeLeftSidebar')"
      aria-orientation="vertical"
      :aria-valuemin="LEFT_PANE_MIN"
      :aria-valuemax="LEFT_PANE_MAX"
      :aria-valuenow="leftPaneWidth"
      tabindex="0"
      @pointerdown="startPaneResize('left', $event)"
      @keydown="handleResizeKeydown('left', $event)"
    />
    <WorkGraphWorkspace
      v-if="graphs.standaloneOpen"
      class="work-graph-standalone"
      standalone
    />
  </div>

  <Teleport to="body">
    <FloatingWorkGraphWindow v-if="graphs.floatingGraph" />
    <FloatingDocumentsLayer
      :windows="floatingDocuments.windows.value"
      :highlighted-key="floatingDocuments.highlightedKey.value"
      :auto-save-enabled="editorAutoSaveEnabled"
      :consume-initial-seed="floatingDocuments.consumeInitialSeed"
      :register-flush-handler="floatingDocuments.registerFlushHandler"
      :catalog-host="floatingCatalogHost"
      :long-host="floatingLongHost"
      :mystery-host="floatingMysteryHost"
      @focus="floatingDocuments.focusFloating"
      @close="floatingDocuments.closeFloating"
      @update-rect="floatingDocuments.updateRect"
    />
    <ChatAssistantOverlay
      v-if="chatAssistant.visible.value"
      active
      :conversation-for-key="conversationForKey"
      :catalog-snapshot="catalogSnapshot"
      :long-books="longBooks"
      :runtime-available="hasDesktopRuntime"
      :seed="chatAssistant.seed.value"
      @minimize="chatAssistant.minimize"
      @seed-applied="chatAssistant.clearSeed"
    />
  </Teleport>

  <BookBindingsDialog
    v-if="bookBindingsTarget"
    :key="bookBindingsTarget.bookId"
    :target="bookBindingsTarget"
  />
  <WorkspaceDialogLayer
    v-if="workspaceDialogModule"
    :module="workspaceDialogModule"
    @close-book-resource="closeBookDialog"
    @rename-book="renameBook"
    @remove-book="removeBook"
    @delete-book="deleteBook"
    @close-plot-structure="closeShortStructureDialog"
    @open-book-rename="
      (id) => {
        const node = resourceNode(id);
        if (node) void openBookDialog('rename', node);
      }
    "
    @we-media-stage-mutation="mutateWeMediaStages"
    @plot-structure-mutation="mutatePlotStructure"
    @character-structure-mutation="mutateCharacterStructure"
    @save-writing-context="saveWritingContext"
    @close-character-item="closeCharacterItemDialog"
    @submit-character-item="submitCharacterItemDialog"
    @close-export-short="closeBookExportDialog"
    @export-short="exportBookManuscript"
    @close-export-long="closeLongExportDialog"
    @export-long="exportLongBookManuscript"
    @close-library-removal="libraryRemovalDialog = null"
    @confirm-library-removal="confirmLibraryRemoval"
    @close-create-book="closeCreateBookDialog"
    @submit-create-book="createCreativeBook"
    @close-book-transfer="bookTransferDialogMode = null"
    @select-book-transfer="handleBookTransferSelect"
    @close-continuation-import="closeContinuationImportDialog"
    @confirm-continuation-import="confirmContinuationImport"
    @close-legacy-sync="closeLegacySyncDialog"
    @confirm-legacy-sync="confirmLegacySync"
    @close-long-structure="closeLongStructureDialog"
    @long-book-action="handleLongBookAction"
    @long-structure-mutation="handleActiveLongStructureMutation"
    @save-long-agents-md="saveLongAgentsMd"
    @sync-long-worldbuilding="handleLongWorldbuildingSync"
    @close-create-long-character="closeLongCharacterCreate"
    @submit-create-long-character="createLongCharacter"
    @close-create-long-worldbuilding-item="closeLongWorldbuildingItemCreate"
    @submit-create-long-worldbuilding-item="createLongWorldbuildingItem"
    @close-create-long-plot-point="closeLongPlotPointCreate"
    @submit-create-long-plot-point="createLongPlotPoint"
    @close-create-long-chapter-card="closeLongChapterCardCreate"
    @submit-create-long-chapter-card="createLongChapterCard"
    @close-delete-long-draft="closeLongDraftSectionDelete"
    @confirm-delete-long-draft="confirmDeleteLongDraftSection"
    @close-delete-long-tree="closeLongTreeItemDelete"
    @confirm-delete-long-tree="confirmDeleteLongTreeItem"
    @close-delete-long-ledger-commit="closeDeleteLongLedgerCommit"
    @confirm-delete-long-ledger-commit="confirmDeleteLongLedgerCommit"
    @close-create-long-volume="closeLongVolumeCreate"
    @submit-create-long-volume="createLongVolume"
    @close-long-rename="closeLongBookRenameDialog"
    @submit-long-rename="renameLongBook"
    @close-long-removal="closeLongBookRemovalDialog"
    @confirm-long-removal="confirmLongBookRemoval"
    @close-library-project="libraryProjectDialog = null"
    @create-library="createCatalogLibrary"
    @create-library-entry="createCatalogLibraryEntry"
    @rename-library="renameCatalogLibrary"
    @rename-library-entry="renameCatalogLibraryEntry"
    @remove-library-entry="removeCatalogLibraryEntry"
    @close-library-package-export="libraryPackage.closeExport"
    @submit-library-package-export="libraryPackage.submitExport"
    @close-library-package-import="libraryPackage.closeImport"
    @choose-library-package-source="libraryPackage.chooseSource"
    @restart-library-package-import="libraryPackage.restartImport"
    @submit-library-package-import="libraryPackage.submitImport"
    @close-external-library-import="externalLibraryImport.close"
    @choose-external-library-import="externalLibraryImport.chooseSource"
    @submit-external-library-import="externalLibraryImport.submit"
    @close-library-entry-move="pendingLibraryEntryMove = null"
    @submit-library-entry-move="confirmCatalogLibraryEntryMove"
    @close-library-group="libraryGroupDialog = null"
    @library-group-quick-created="loadCatalogSnapshot"
    @submit-library-group="saveCatalogLibraryGroup"
    @keep-save-conflict="keepSaveConflictDraft"
    @reload-save-conflict="reloadSaveConflictFromDisk"
    @overwrite-save-conflict="overwriteSaveConflictOnDisk"
    @close-create-expert-section="closeCreateExpertSectionDialog"
    @submit-create-expert-section="confirmCreateExpertSection"
    @close-delete-expert-section="closeRemoveExpertSectionDialog"
    @confirm-delete-expert-section="confirmRemoveExpertSection"
    @close-startup-alert="closeStartupAlert"
  />
  <ImportBookShareDialog
    v-if="bookShareImport.preview.value"
    :preview="bookShareImport.preview.value"
    :selected-material-keys="bookShareImport.selectedMaterialKeys.value"
    :selected-skill-keys="bookShareImport.selectedSkillKeys.value"
    :selected-team-ids="bookShareImport.selectedTeamIds.value"
    :selected-preset-ids="bookShareImport.selectedPresetIds.value"
    :conflict-policy="bookShareImport.conflictPolicy.value"
    :conflict-count="bookShareImport.selectedConflictCount.value"
    :is-replace-danger="bookShareImport.isReplaceDanger.value"
    :importing="bookShareImport.importing.value"
    @close="bookShareImport.closeImportDialog"
    @update:selected-material-keys="
      bookShareImport.selectedMaterialKeys.value = $event
    "
    @update:selected-skill-keys="
      bookShareImport.selectedSkillKeys.value = $event
    "
    @update:selected-team-ids="bookShareImport.selectedTeamIds.value = $event"
    @update:selected-preset-ids="
      bookShareImport.selectedPresetIds.value = $event
    "
    @update:conflict-policy="bookShareImport.conflictPolicy.value = $event"
    @submit="bookShareImport.submitImport"
  />
</template>
