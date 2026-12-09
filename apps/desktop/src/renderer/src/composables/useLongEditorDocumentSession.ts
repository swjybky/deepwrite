import { formatError } from "../i18n/errors";
import { createScopedTranslator } from "../i18n";
import { createId } from "@deepwrite/shared";
import {
  computed,
  getCurrentInstance,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type ComputedRef,
  type Ref
} from "vue";
import {
  type LongArcId,
  type LongFileId,
  type LongReadDocumentResult,
  type LongWorkspaceFileReference,
  type LongWriteDocumentResult,
  type TextViewMode
} from "@deepwrite/contracts";
import { uiMessage } from "../ui-feedback";
import {
  isEditableLongFile,
  resolveLongWorkspaceApi,
  type LongWorkspaceSelection,
  type LongWorkspaceSelectionFile
} from "../types/longWorkspace";
import type { LongEditorRecoveryRecord } from "./useLongEditorRecovery";
import { createLongDocumentLoadQueue } from "./longDocumentLoadQueue";
import {
  floatingDocumentSync,
  type FloatingDocumentSync
} from "./floatingDocumentSync";

const t = createScopedTranslator("workspace.longEditorDocumentSession");

export interface LongDocumentState {
  bookId: string;
  file: LongWorkspaceFileReference;
  content: string;
  savedContent: string;
  loading: boolean;
  saving: boolean;
  loaded: boolean;
  loadError: string | null;
}

export interface LongVolumeOutlineDraft {
  content: string;
  savedContent: string;
  saving: boolean;
}

interface EditorViewportSnapshot {
  documentKey: string;
  scrollTop: number;
  selectionStart: number;
  selectionEnd: number;
  selectionDirection: "forward" | "backward" | "none";
  focused: boolean;
}

const DOCUMENT_PAGE_CHARACTERS = 256 * 1024;
const AUTO_SAVE_DELAY_MS = 800;
export const SELECTION_PREFETCH_DELAY_MS = 250;
export const MAX_CLEAN_CACHED_DOCUMENTS = 20;

export function useLongEditorDocumentSession(options: {
  props: {
    bookId: string;
    selection: LongWorkspaceSelection | null;
    locked?: boolean;
    autoSaveEnabled: boolean;
  };
  emit: {
    (event: "saved", result: LongWriteDocumentResult): void;
    (
      event: "contextChange",
      context: {
        bookId: string;
        fileId: LongFileId;
      } | null
    ): void;
  };
  documentStates: Ref<Record<string, LongDocumentState>>;
  volumeOutlineDrafts: Ref<Record<string, LongVolumeOutlineDraft>>;
  plotPointSummaryDrafts: Ref<Record<string, LongVolumeOutlineDraft>>;
  currentSelectionFile: ComputedRef<LongWorkspaceSelectionFile | undefined>;
  pendingFileId?: Readonly<Ref<string | null>>;
  currentReadOnly: ComputedRef<boolean>;
  currentDirty: ComputedRef<boolean>;
  currentIsStructuredText: ComputedRef<boolean>;
  currentIsWorldbuildingList: ComputedRef<boolean>;
  viewMode: Ref<TextViewMode>;
  editorInput: Ref<HTMLTextAreaElement | null>;
  isComposing?: Readonly<Ref<boolean>>;
  activeWorldbuildingItemId: Ref<string | null>;
  activeBookLineVolumeId: Ref<string | null>;
  activeBookLineContentTab: Ref<"outline" | "foreshadowing">;
  activePlotPointTab: Ref<"summary" | "storyline" | "foreshadowing">;
  activeStoryPlotId: Ref<string | null>;
  saveVolumeOutline: (volumeId: string) => Promise<boolean>;
  savePlotPointContent: (
    plotPointId: LongArcId,
    field?: "summary"
  ) => Promise<boolean>;
  readRecoveryRecord: (
    bookId: string,
    fileId: LongFileId
  ) =>
    LongEditorRecoveryRecord | null | Promise<LongEditorRecoveryRecord | null>;
  clearRecoveryRecordForKey: (
    key: string,
    bookId: string,
    fileId: string
  ) => void;
  persistRecoveryForKey: (key: string) => void;
  scheduleRecoveryWrite?: (key: string) => void;
  onExternalContentChange?: (key: string) => void;
  sync?: FloatingDocumentSync;
  selectionPrefetchDelayMs?: number;
  maxCleanCachedDocuments?: number;
}): {
  heldSelectionFile: Ref<LongWorkspaceSelectionFile | null>;
  workspaceSavePending: Ref<boolean>;
  manualSaving: Ref<boolean>;
  currentState: ComputedRef<LongDocumentState | undefined>;
  isDocumentSwitchPending: ComputedRef<boolean>;
  displayDocumentState: ComputedRef<LongDocumentState | undefined>;
  showEditorLoading: ComputedRef<boolean>;
  showEditorLoadError: ComputedRef<boolean>;
  stateKey: (fileId: string, bookId?: string) => string;
  replaceDocumentState: (key: string, state: LongDocumentState) => void;
  loadWorkspaceDocument: (
    selectedFile: LongWorkspaceSelectionFile,
    force?: boolean
  ) => Promise<void>;
  loadSelectedDocument: (force?: boolean) => Promise<void>;
  prefetchWorldbuildingSelectionFiles: () => Promise<void>;
  prefetchActiveSelectionFiles: () => Promise<void>;
  ensureDocumentsLoaded: (
    files: LongWorkspaceSelectionFile[]
  ) => Promise<boolean>;
  saveDocumentState: (
    key: string,
    announceSuccess: boolean
  ) => Promise<boolean>;
  saveCurrentDocument: () => Promise<void>;
  saveAllChanges: () => Promise<boolean>;
  notifyContentEdited: (key: string) => void;
} {
  const { props, emit } = options;
  const { documentStates } = options;
  const sync = options.sync ?? floatingDocumentSync;
  const syncSenderId = createId("long-editor-session");
  const syncSubscriptions = new Map<string, () => void>();
  let canSubscribeSync = getCurrentInstance() === null;
  if (!canSubscribeSync) {
    onMounted(() => {
      if (disposed) return;
      canSubscribeSync = true;
      for (const [key, state] of Object.entries(documentStates.value)) {
        if (!state?.loaded) continue;
        ensureSyncSubscription(key);
        sync.publishLongLoaded({
          key,
          senderId: syncSenderId,
          bookId: state.bookId,
          fileId: state.file.id,
          content: state.content,
          savedContent: state.savedContent,
          file: state.file
        });
      }
    });
  }
  const heldSelectionFile = ref<LongWorkspaceSelectionFile | null>(null);
  const workspaceSavePending = ref(false);
  const manualSaving = ref(false);
  const requestClockByFile = new Map<string, number>();
  const inflightDocumentLoads = new Map<string, Promise<void>>();
  const documentAccessOrder = new Map<string, number>();
  const documentLoadQueue = createLongDocumentLoadQueue();
  const selectionPrefetchDelayMs =
    options.selectionPrefetchDelayMs ?? SELECTION_PREFETCH_DELAY_MS;
  const maxCleanCachedDocuments = Math.max(
    1,
    options.maxCleanCachedDocuments ?? MAX_CLEAN_CACHED_DOCUMENTS
  );
  let accessClock = 0;
  let requestClock = 0;
  let activeSavePromise: Promise<boolean> | null = null;
  let pendingSaveViewport: EditorViewportSnapshot | null = null;
  let completedSaveViewport: EditorViewportSnapshot | null = null;
  let worldbuildingPrefetchRequest = 0;
  let selectionPrefetchRequest = 0;
  let selectionPrefetchTimer: ReturnType<typeof setTimeout> | undefined;
  let deferredSelectedReload: {
    bookId: string;
    fileId: LongFileId;
    force: boolean;
  } | null = null;

  function stateKey(fileId: string, bookId = props.bookId): string {
    return `${bookId}\u0000${fileId}`;
  }

  function ensureSyncSubscription(key: string): void {
    if (disposed || !canSubscribeSync || syncSubscriptions.has(key)) return;
    const unsubscribe = sync.subscribeLong(key, syncSenderId, (event) => {
      const state = documentStates.value[key];
      if (!state) return;
      if (event.type === "live") {
        if (!state.loaded || state.content === event.content) return;
        state.content = event.content;
        if (state.content === state.savedContent) {
          options.clearRecoveryRecordForKey(key, state.bookId, state.file.id);
        } else if (options.scheduleRecoveryWrite) {
          options.scheduleRecoveryWrite(key);
        } else {
          options.persistRecoveryForKey(key);
        }
        options.onExternalContentChange?.(key);
        return;
      }
      if (event.type === "saved") {
        replaceDocumentState(key, {
          ...state,
          file: event.result?.file ?? state.file,
          savedContent: event.content,
          saving: false,
          loaded: true,
          loadError: null
        });
        if (state.content === event.content) {
          options.clearRecoveryRecordForKey(
            key,
            state.bookId,
            event.result?.file.id ?? state.file.id
          );
        } else {
          options.persistRecoveryForKey(key);
        }
        return;
      }
      if (
        event.type === "loaded" &&
        state.loaded &&
        state.content === state.savedContent &&
        state.content !== event.content
      ) {
        replaceDocumentState(key, {
          ...state,
          file: event.file ?? state.file,
          content: event.content,
          savedContent: event.savedContent,
          loading: false,
          loadError: null
        });
        options.onExternalContentChange?.(key);
      }
    });
    syncSubscriptions.set(key, unsubscribe);
  }

  function releaseSyncSubscription(key: string): void {
    const unsubscribe = syncSubscriptions.get(key);
    if (!unsubscribe) return;
    syncSubscriptions.delete(key);
    unsubscribe();
  }

  function notifyContentEdited(key: string): void {
    const state = documentStates.value[key];
    if (!state || !state.loaded) return;
    ensureSyncSubscription(key);
    sync.publishLongLive({
      key,
      senderId: syncSenderId,
      bookId: state.bookId,
      fileId: state.file.id,
      content: state.content
    });
  }

  const currentState = computed<LongDocumentState | undefined>(() => {
    const selectedFile = options.currentSelectionFile.value;
    return selectedFile
      ? documentStates.value[stateKey(selectedFile.file.id)]
      : undefined;
  });
  const isDocumentSwitchPending = computed(() => {
    const target = options.currentSelectionFile.value;
    if (!target) return false;
    const targetState = documentStates.value[stateKey(target.file.id)];
    if (targetState?.loaded || Boolean(targetState?.content)) return false;
    const held = heldSelectionFile.value;
    if (!held || held.file.id === target.file.id) return false;
    const heldState = documentStates.value[stateKey(held.file.id)];
    return Boolean(heldState?.loaded || heldState?.content);
  });
  const displayDocumentState = computed<LongDocumentState | undefined>(() => {
    if (isDocumentSwitchPending.value && heldSelectionFile.value) {
      return documentStates.value[stateKey(heldSelectionFile.value.file.id)];
    }
    return currentState.value;
  });
  const showEditorLoading = computed(() => {
    if (isDocumentSwitchPending.value) return false;
    const state = currentState.value;
    return Boolean(state?.loading && !state.loaded && !state.content);
  });
  const showEditorLoadError = computed(() => {
    if (isDocumentSwitchPending.value) return false;
    const state = currentState.value;
    return Boolean(state?.loadError && !state.loaded && !state.content);
  });

  function touchDocumentAccess(key: string): void {
    documentAccessOrder.set(key, ++accessClock);
  }

  function evictCleanDocumentStatesIfNeeded(): void {
    const docs = documentStates.value;
    const protectedKeys = new Set<string>();
    const activeFile = options.currentSelectionFile.value;
    if (activeFile) protectedKeys.add(stateKey(activeFile.file.id));
    if (heldSelectionFile.value) {
      protectedKeys.add(stateKey(heldSelectionFile.value.file.id));
    }
    for (const file of props.selection?.files ?? []) {
      protectedKeys.add(stateKey(file.file.id));
    }

    let cleanCount = 0;
    const evictable: Array<{ key: string; order: number }> = [];
    for (const key in docs) {
      const state = docs[key];
      if (!state) continue;
      const dirty = state.loaded && state.content !== state.savedContent;
      if (
        dirty ||
        state.loading ||
        state.saving ||
        inflightDocumentLoads.has(key)
      ) {
        continue;
      }
      cleanCount += 1;
      if (!protectedKeys.has(key)) {
        evictable.push({ key, order: documentAccessOrder.get(key) ?? 0 });
      }
    }
    if (cleanCount <= maxCleanCachedDocuments || !evictable.length) return;

    evictable.sort((a, b) => a.order - b.order);
    const excess = cleanCount - maxCleanCachedDocuments;
    const toRemove = evictable.slice(0, excess);
    if (!toRemove.length) return;
    const nextDocs = { ...docs };
    for (const { key } of toRemove) {
      delete nextDocs[key];
      documentAccessOrder.delete(key);
      requestClockByFile.delete(key);
      releaseSyncSubscription(key);
    }
    documentStates.value = nextDocs;
  }

  function replaceDocumentState(key: string, state: LongDocumentState): void {
    touchDocumentAccess(key);
    documentStates.value = {
      ...documentStates.value,
      [key]: state
    };
  }

  function currentEditorViewportKey(): string {
    return [
      props.bookId,
      props.selection?.key ?? "",
      options.currentSelectionFile.value?.file.id ?? "",
      options.activeWorldbuildingItemId.value ?? "",
      options.activeBookLineVolumeId.value ?? "",
      options.activeBookLineContentTab.value,
      props.selection?.plotPointId ?? "",
      options.activePlotPointTab.value,
      options.activeStoryPlotId.value ?? "",
      props.selection?.chapterCardId ?? ""
    ].join("\u0000");
  }

  function captureCurrentEditorViewport(): EditorViewportSnapshot | null {
    const input = options.editorInput.value;
    if (
      !input ||
      options.viewMode.value !== "edit" ||
      options.isComposing?.value
    )
      return null;
    return {
      documentKey: currentEditorViewportKey(),
      scrollTop: input.scrollTop,
      selectionStart: input.selectionStart,
      selectionEnd: input.selectionEnd,
      selectionDirection: input.selectionDirection,
      focused: input.ownerDocument?.activeElement === input
    };
  }

  async function restoreCurrentEditorViewport(
    snapshot: EditorViewportSnapshot | null
  ): Promise<void> {
    if (!snapshot) return;
    await nextTick();
    if (
      options.viewMode.value !== "edit" ||
      options.isComposing?.value ||
      currentEditorViewportKey() !== snapshot.documentKey
    ) {
      return;
    }
    const input = options.editorInput.value;
    if (!input) return;
    if (snapshot.focused && input.ownerDocument.activeElement !== input) {
      input.focus({ preventScroll: true });
    }
    if (
      input.selectionStart !== snapshot.selectionStart ||
      input.selectionEnd !== snapshot.selectionEnd ||
      input.selectionDirection !== snapshot.selectionDirection
    ) {
      input.setSelectionRange(
        snapshot.selectionStart,
        snapshot.selectionEnd,
        snapshot.selectionDirection
      );
    }
    if (Math.abs(input.scrollTop - snapshot.scrollTop) > 0.5) {
      input.scrollTop = snapshot.scrollTop;
    }
  }

  const currentVisibleSaving = computed(() => {
    if (options.currentIsStructuredText.value) {
      const plotPointId = props.selection?.plotPointId;
      if (plotPointId && options.activePlotPointTab.value === "summary") {
        return Boolean(
          options.plotPointSummaryDrafts.value[plotPointId]?.saving
        );
      }
      const volumeId = options.activeBookLineVolumeId.value;
      if (volumeId && options.activeBookLineContentTab.value === "outline") {
        return Boolean(options.volumeOutlineDrafts.value[volumeId]?.saving);
      }
    }
    return Boolean(currentState.value?.saving);
  });

  watch(
    currentVisibleSaving,
    (saving, wasSaving) => {
      if (saving) {
        if (!wasSaving) {
          pendingSaveViewport =
            captureCurrentEditorViewport() ?? pendingSaveViewport;
        }
        return;
      }
      if (!wasSaving || !pendingSaveViewport) return;
      const latest = captureCurrentEditorViewport();
      if (!latest || latest.documentKey !== pendingSaveViewport.documentKey) {
        return;
      }
      // The editor stays writable during persistence. Capture immediately
      // before the successful result patches its reactive state so later
      // restoration never rewinds scrolling or selection to save-start values.
      pendingSaveViewport = latest;
      completedSaveViewport = latest;
    },
    { flush: "pre" }
  );

  function initializeLoadingState(
    key: string,
    bookId: string,
    file: LongWorkspaceFileReference
  ): void {
    const existing = documentStates.value[key];
    const dirty = existing
      ? existing.loaded && existing.content !== existing.savedContent
      : false;
    const refreshingJustSavedDocument = Boolean(
      pendingSaveViewport &&
      pendingSaveViewport.documentKey === currentEditorViewportKey() &&
      options.currentSelectionFile.value?.file.id === file.id
    );
    replaceDocumentState(key, {
      bookId,
      file,
      content: existing?.content ?? "",
      savedContent: existing?.savedContent ?? "",
      loading: true,
      saving: false,
      // Keep the just-saved editor mounted while the refreshed file is read.
      // `loading` still makes the textarea read-only, without flashing a loading
      // placeholder or swapping the editor background during the refresh.
      loaded: dirty || refreshingJustSavedDocument,
      loadError: null
    });
  }

  function assertSameReadSnapshot(
    first: LongReadDocumentResult,
    next: LongReadDocumentResult
  ): void {
    if (
      first.file.id !== next.file.id ||
      first.file.updatedAt !== next.file.updatedAt ||
      first.totalCharacters !== next.totalCharacters
    ) {
      throw new Error(t("theLongFormFileChangedWhileItsPagesWere"));
    }
  }

  async function loadWorkspaceDocument(
    selectedFile: LongWorkspaceSelectionFile,
    force = false,
    first = false
  ): Promise<void> {
    const bookId = props.bookId;
    await documentLoadQueue.load(
      () => readWorkspaceDocument(selectedFile, force, bookId),
      first
    );
  }

  async function readWorkspaceDocument(
    selectedFile: LongWorkspaceSelectionFile,
    force: boolean,
    bookId: string
  ): Promise<void> {
    if (selectedFile.inlineContent !== undefined) {
      const key = stateKey(selectedFile.file.id, bookId);
      const content = selectedFile.inlineContent;
      ensureSyncSubscription(key);
      replaceDocumentState(key, {
        bookId,
        file: selectedFile.file,
        content,
        savedContent: content,
        loading: false,
        saving: false,
        loaded: true,
        loadError: null
      });
      sync.publishLongLoaded({
        key,
        senderId: syncSenderId,
        bookId,
        fileId: selectedFile.file.id,
        content,
        savedContent: content,
        file: selectedFile.file
      });
      return;
    }
    const api = resolveLongWorkspaceApi();
    if (!api) {
      uiMessage.warning(
        t("theLongFormWorkspaceIsUnavailableInThisEnvironment")
      );
      return;
    }

    const key = stateKey(selectedFile.file.id, bookId);
    const existing = documentStates.value[key];
    if (
      !force &&
      existing?.loaded &&
      !existing.loading &&
      (existing.file.updatedAt === selectedFile.file.updatedAt ||
        existing.content !== existing.savedContent)
    ) {
      return;
    }
    if (
      options.isComposing?.value &&
      existing?.loaded &&
      options.currentSelectionFile.value?.file.id === selectedFile.file.id
    ) {
      deferredSelectedReload = { bookId, fileId: selectedFile.file.id, force };
      return;
    }
    const inflight = inflightDocumentLoads.get(key);
    if (
      !force &&
      inflight &&
      existing?.file.updatedAt === selectedFile.file.updatedAt
    ) {
      await inflight;
      return;
    }
    const ownRequest = ++requestClock;
    requestClockByFile.set(key, ownRequest);
    initializeLoadingState(key, bookId, selectedFile.file);

    let loadPromise: Promise<void> | null = null;
    loadPromise = (async () => {
      try {
        let offset = 0;
        const contentChunks: string[] = [];
        let firstPage: LongReadDocumentResult | undefined;
        while (true) {
          const page = await api.readDocument({
            bookId,
            fileId: selectedFile.file.id,
            offset,
            maxCharacters: DOCUMENT_PAGE_CHARACTERS
          });
          if (requestClockByFile.get(key) !== ownRequest) return;
          if (page.file.id !== selectedFile.file.id) {
            throw new Error(t("theLoadedLongFormDocumentDoesNotMatchThe"));
          }
          if (firstPage) {
            assertSameReadSnapshot(firstPage, page);
          } else {
            firstPage = page;
          }
          contentChunks.push(page.content);
          if (page.nextOffset === null) break;
          if (page.nextOffset <= offset) {
            throw new Error(
              t("theLongFormDocumentHasAnInvalidPaginationCursor")
            );
          }
          offset = page.nextOffset;
        }

        if (!firstPage || requestClockByFile.get(key) !== ownRequest) return;
        const content = contentChunks.join("");
        // `locked` is a transient write barrier (proposal approval / send
        // preflight), not a property of the document. Recovery still needs to be
        // discovered while that barrier is active so it is not silently skipped
        // until a later remount.
        const editable =
          !selectedFile.readOnly && isEditableLongFile(firstPage.file);
        const recoveryResult = editable
          ? options.readRecoveryRecord(bookId, firstPage.file.id)
          : null;
        const recovery =
          recoveryResult &&
          typeof (
            recoveryResult as PromiseLike<LongEditorRecoveryRecord | null>
          ).then === "function"
            ? await recoveryResult
            : (recoveryResult as LongEditorRecoveryRecord | null);
        if (requestClockByFile.get(key) !== ownRequest) return;
        ensureSyncSubscription(key);
        const peerSnapshot = sync.getLongSnapshot(key);
        const usePeerDraft =
          !force &&
          !recovery &&
          editable &&
          sync.hasOtherLongSubscribers(key, syncSenderId) &&
          Boolean(
            peerSnapshot?.loaded &&
            peerSnapshot.content !== peerSnapshot.savedContent
          );
        const recoveredContent =
          recovery && recovery.content !== content
            ? recovery.content
            : usePeerDraft && peerSnapshot
              ? peerSnapshot.content
              : content;
        replaceDocumentState(key, {
          bookId,
          file: firstPage.file,
          content: recoveredContent,
          savedContent: content,
          loading: false,
          saving: false,
          loaded: true,
          loadError: null
        });
        sync.publishLongLoaded({
          key,
          senderId: syncSenderId,
          bookId,
          fileId: firstPage.file.id,
          content: recoveredContent,
          savedContent: content,
          file: firstPage.file
        });
        if (recovery?.content === content) {
          options.clearRecoveryRecordForKey(key, bookId, firstPage.file.id);
        } else if (recovery) {
          uiMessage.info(
            t("restoredUnsavedLocalContentFor", {
              value: props.selection?.title ?? firstPage.file.path
            })
          );
        }
        if (
          props.bookId === bookId &&
          !props.selection?.key.startsWith("chapter:") &&
          options.currentSelectionFile.value?.file.id === firstPage.file.id
        ) {
          emit("contextChange", {
            bookId,
            fileId: firstPage.file.id
          });
        }
      } catch (error: unknown) {
        const latest = documentStates.value[key];
        if (requestClockByFile.get(key) === ownRequest && latest) {
          const message = formatError(error, t("couldNotReadTheLongFormFile"));
          replaceDocumentState(key, {
            ...latest,
            loading: false,
            // Preserve previously shown text while the failed read is retried.
            loaded: false,
            loadError: message
          });
          uiMessage.error(message);
        }
      } finally {
        if (inflightDocumentLoads.get(key) === loadPromise) {
          inflightDocumentLoads.delete(key);
        }
        evictCleanDocumentStatesIfNeeded();
      }
    })();
    inflightDocumentLoads.set(key, loadPromise);
    await loadPromise;
  }

  async function loadSelectedDocument(force = false): Promise<void> {
    const selectedFile = options.currentSelectionFile.value;
    if (!selectedFile) return;
    await loadWorkspaceDocument(selectedFile, force, true);
  }

  async function prefetchWorldbuildingSelectionFiles(): Promise<void> {
    if (!options.currentIsWorldbuildingList.value) return;
    const selection = props.selection;
    if (!selection?.files.length) return;
    const request = ++worldbuildingPrefetchRequest;
    const bookId = props.bookId;
    const selectionKey = selection.key;
    const files = [...selection.files];
    await documentLoadQueue.prefetch(
      files.map((file) => async () => {
        if (
          request !== worldbuildingPrefetchRequest ||
          props.bookId !== bookId ||
          props.selection?.key !== selectionKey
        ) {
          return;
        }
        await readWorkspaceDocument(file, false, bookId);
      })
    );
  }

  function cancelSelectionPrefetch(): void {
    if (selectionPrefetchTimer !== undefined) {
      clearTimeout(selectionPrefetchTimer);
      selectionPrefetchTimer = undefined;
    }
    selectionPrefetchRequest += 1;
    documentLoadQueue.cancelPrefetch();
  }

  async function prefetchActiveSelectionFiles(): Promise<void> {
    // Worldbuilding list has its own prefetch. Avoid unbounded sibling character
    // prefetches: only warm the files belonging to the active selection.
    if (options.currentIsWorldbuildingList.value) return;
    const selection = props.selection;
    if (!selection?.files.length) return;
    const request = ++selectionPrefetchRequest;
    const bookId = props.bookId;
    const selectionKey = selection.key;
    const characterId = selection.characterId ?? null;
    const selectedFileId = options.currentSelectionFile.value?.file.id;
    const files = selection.files.filter((file) => {
      if (file.file.id === selectedFileId) return false;
      const existing = documentStates.value[stateKey(file.file.id, bookId)];
      return !(
        existing &&
        existing.loaded &&
        existing.file.updatedAt === file.file.updatedAt
      );
    });
    if (!files.length) return;
    await documentLoadQueue.prefetch(
      files.map((file) => async () => {
        if (
          request !== selectionPrefetchRequest ||
          props.bookId !== bookId ||
          props.selection?.key !== selectionKey ||
          (characterId !== null &&
            (props.selection?.characterId ?? null) !== characterId)
        ) {
          return;
        }
        await readWorkspaceDocument(file, false, bookId);
      })
    );
  }

  async function ensureDocumentsLoaded(
    files: LongWorkspaceSelectionFile[]
  ): Promise<boolean> {
    if (!files.length) return true;
    await Promise.all(files.map((file) => loadWorkspaceDocument(file)));
    return files.every((file) => {
      const state = documentStates.value[stateKey(file.file.id)];
      return Boolean(state?.loaded || state?.content);
    });
  }

  async function saveDocumentState(
    key: string,
    announceSuccess: boolean
  ): Promise<boolean> {
    const api = resolveLongWorkspaceApi();
    const state = documentStates.value[key];
    if (
      !api ||
      !state ||
      state.loading ||
      state.saving ||
      state.content === state.savedContent
    ) {
      if (!api) {
        uiMessage.warning(
          t("theLongFormWorkspaceIsUnavailableInThisEnvironment")
        );
      }
      return Boolean(api && state && !state.loading && !state.saving);
    }

    const bookId = state.bookId;
    const submittedContent = state.content;
    ensureSyncSubscription(key);
    replaceDocumentState(key, { ...state, saving: true });
    try {
      let wroteResult: LongWriteDocumentResult | undefined;
      let skippedBecauseAlreadySaved = false;
      await sync.serializeLongWrite(key, async () => {
        const peerSnapshot = sync.getLongSnapshot(key);
        const latestBeforeWrite = documentStates.value[key];
        const latestSaved =
          peerSnapshot?.loaded && peerSnapshot.savedContent === submittedContent
            ? peerSnapshot.savedContent
            : latestBeforeWrite?.savedContent;
        if (latestSaved === submittedContent) {
          skippedBecauseAlreadySaved = true;
          if (latestBeforeWrite) {
            replaceDocumentState(key, {
              ...latestBeforeWrite,
              file: peerSnapshot?.file ?? latestBeforeWrite.file,
              savedContent: submittedContent,
              saving: false,
              loaded: true,
              loadError: null
            });
          }
          return;
        }
        const result = await api.writeDocument({
          bookId,
          fileId: state.file.id,
          content: submittedContent
        });
        wroteResult = result;
        const latest = documentStates.value[key];
        if (!latest) return;
        replaceDocumentState(key, {
          ...latest,
          file: result.file,
          savedContent: submittedContent,
          saving: false,
          loaded: true,
          loadError: null
        });
        sync.publishLongSaved({
          key,
          senderId: syncSenderId,
          bookId,
          fileId: state.file.id,
          content: submittedContent,
          result
        });
      });
      if (!documentStates.value[key]) return false;
      evictCleanDocumentStatesIfNeeded();
      if (wroteResult && !skippedBecauseAlreadySaved) {
        emit("saved", wroteResult);
        if (
          props.bookId === bookId &&
          !props.selection?.key.startsWith("chapter:") &&
          options.currentSelectionFile.value?.file.id === wroteResult.file.id
        ) {
          emit("contextChange", {
            bookId,
            fileId: wroteResult.file.id
          });
        }
      }
      const savedState = documentStates.value[key];
      if (savedState?.content === savedState?.savedContent) {
        options.clearRecoveryRecordForKey(key, bookId, savedState.file.id);
      } else if (savedState) {
        options.persistRecoveryForKey(key);
      }
      if (announceSuccess) {
        if (savedState?.content === savedState?.savedContent) {
          uiMessage.success(
            t("saved", {
              value: props.selection?.title ?? state.file.path
            })
          );
        } else {
          uiMessage.info(t("theSubmittedContentWasSavedNewEditsMadeDuring"));
        }
      }
      return true;
    } catch (error: unknown) {
      const latest = documentStates.value[key];
      if (latest) {
        replaceDocumentState(key, { ...latest, saving: false });
      }
      const message = formatError(error, t("couldNotSaveTheLongFormFile"));
      uiMessage.error(message);
      return false;
    }
  }

  function runExclusiveSave(task: () => Promise<boolean>): Promise<boolean> {
    if (activeSavePromise) return activeSavePromise;
    workspaceSavePending.value = true;
    const pending = task().finally(() => {
      workspaceSavePending.value = false;
      if (activeSavePromise === pending) {
        activeSavePromise = null;
      }
    });
    activeSavePromise = pending;
    return pending;
  }

  async function saveCurrentDocument(): Promise<void> {
    if (manualSaving.value) return;
    manualSaving.value = true;
    try {
      await persistCurrentDocument();
    } finally {
      manualSaving.value = false;
    }
  }

  async function persistCurrentDocument(): Promise<void> {
    const viewport = captureCurrentEditorViewport();
    pendingSaveViewport = viewport;
    completedSaveViewport = null;
    if (options.currentIsStructuredText.value) {
      let saved = true;
      if (!options.currentReadOnly.value && options.currentDirty.value) {
        saved = await saveAllChanges();
      }
      await restoreCurrentEditorViewport(
        completedSaveViewport ?? pendingSaveViewport ?? viewport
      );
      completedSaveViewport = null;
      if (!saved && pendingSaveViewport === viewport) {
        pendingSaveViewport = null;
      }
      return;
    }
    const selectedFile = options.currentSelectionFile.value;
    if (
      !selectedFile ||
      options.currentReadOnly.value ||
      !options.currentDirty.value
    ) {
      pendingSaveViewport = null;
      return;
    }
    const saved = await runExclusiveSave(() =>
      saveDocumentState(stateKey(selectedFile.file.id), true)
    );
    await restoreCurrentEditorViewport(
      completedSaveViewport ?? pendingSaveViewport ?? viewport
    );
    completedSaveViewport = null;
    if (!saved && pendingSaveViewport === viewport) {
      pendingSaveViewport = null;
    }
  }

  /** Writes all dirty long-form drafts through the existing serialized save lane. */
  async function persistAllChanges(announceResult: boolean): Promise<boolean> {
    if (options.isComposing?.value) return false;
    if (activeSavePromise && !(await activeSavePromise)) {
      return false;
    }
    if (options.isComposing?.value) return false;
    const bookPrefix = `${props.bookId}\u0000`;
    const dirtyKeys = Object.entries(documentStates.value)
      .filter(
        ([key, state]) =>
          key.startsWith(bookPrefix) &&
          state.loaded &&
          state.content !== state.savedContent
      )
      .map(([key]) => key);
    const dirtyVolumeIds = Object.entries(options.volumeOutlineDrafts.value)
      .filter(
        ([, draft]) => !draft.saving && draft.content !== draft.savedContent
      )
      .map(([volumeId]) => volumeId);
    const dirtyPlotPointSummaryIds = Object.entries(
      options.plotPointSummaryDrafts.value
    )
      .filter(
        ([, draft]) => !draft.saving && draft.content !== draft.savedContent
      )
      .map(([plotPointId]) => plotPointId as LongArcId);
    if (
      !dirtyKeys.length &&
      !dirtyVolumeIds.length &&
      !dirtyPlotPointSummaryIds.length
    ) {
      return true;
    }

    const saved = await runExclusiveSave(async () => {
      for (const key of dirtyKeys) {
        if (!(await saveDocumentState(key, false))) {
          return false;
        }
      }
      for (const volumeId of dirtyVolumeIds) {
        if (!(await options.saveVolumeOutline(volumeId))) {
          return false;
        }
      }
      for (const plotPointId of dirtyPlotPointSummaryIds) {
        if (!(await options.savePlotPointContent(plotPointId, "summary"))) {
          return false;
        }
      }
      // Editing remains available during an asynchronous save. A keystroke
      // after a file's submitted snapshot must keep navigation blocked instead
      // of being mistaken for part of the successful write.
      return (
        !options.isComposing?.value &&
        !Object.entries(documentStates.value).some(
          ([key, state]) =>
            key.startsWith(bookPrefix) &&
            state.loaded &&
            state.content !== state.savedContent
        ) &&
        !Object.values(options.volumeOutlineDrafts.value).some(
          (draft) => draft.content !== draft.savedContent
        ) &&
        !Object.values(options.plotPointSummaryDrafts.value).some(
          (draft) => draft.content !== draft.savedContent
        )
      );
    });
    if (saved && announceResult) {
      const savedCount =
        dirtyKeys.length +
        dirtyVolumeIds.length +
        dirtyPlotPointSummaryIds.length;
      uiMessage.success(
        t("automaticallySavedLongFormChangesBeforeLeaving", {
          savedCount: savedCount
        })
      );
    } else if (!saved && announceResult) {
      uiMessage.warning(
        t("longFormChangesAreStillUnsavedNavigationWasCanceled")
      );
    }
    return saved;
  }

  async function saveAllChanges(): Promise<boolean> {
    return persistAllChanges(true);
  }

  let autoSaveTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  function cancelAutoSave(): void {
    if (autoSaveTimer !== undefined) clearTimeout(autoSaveTimer);
    autoSaveTimer = undefined;
  }

  function scheduleAutoSave(): void {
    cancelAutoSave();
    if (
      disposed ||
      !props.autoSaveEnabled ||
      props.locked ||
      options.isComposing?.value
    )
      return;
    const bookId = props.bookId;
    const prefix = `${bookId}\u0000`;
    let hasDirtyChanges = false;
    const docs = documentStates.value;
    for (const key in docs) {
      const state = docs[key];
      if (
        state &&
        key.startsWith(prefix) &&
        state.loaded &&
        state.content !== state.savedContent
      ) {
        hasDirtyChanges = true;
        break;
      }
    }
    if (!hasDirtyChanges) {
      const volumes = options.volumeOutlineDrafts.value;
      for (const key in volumes) {
        const draft = volumes[key];
        if (draft && draft.content !== draft.savedContent) {
          hasDirtyChanges = true;
          break;
        }
      }
    }
    if (!hasDirtyChanges) {
      const plots = options.plotPointSummaryDrafts.value;
      for (const key in plots) {
        const draft = plots[key];
        if (draft && draft.content !== draft.savedContent) {
          hasDirtyChanges = true;
          break;
        }
      }
    }
    if (!hasDirtyChanges) return;
    autoSaveTimer = setTimeout(() => {
      autoSaveTimer = undefined;
      void (async () => {
        if (activeSavePromise) await activeSavePromise;
        if (
          disposed ||
          !props.autoSaveEnabled ||
          props.locked ||
          options.isComposing?.value ||
          props.bookId !== bookId
        ) {
          return;
        }
        await persistAllChanges(false);
      })();
    }, AUTO_SAVE_DELAY_MS);
  }

  let dirtyWatchGeneration = 0;
  let lastWatchedBookId = "";
  const lastWatchedContents = new Map<string, string>();
  watch(
    () => {
      const bookId = props.bookId;
      const prefix = `${bookId}\u0000`;
      let changed = bookId !== lastWatchedBookId;
      let activeCount = 0;
      const docs = documentStates.value;
      for (const key in docs) {
        const state = docs[key];
        if (!state || !state.loaded || !key.startsWith(prefix)) continue;
        activeCount += 1;
        const content = state.content;
        if (lastWatchedContents.get(key) !== content) {
          lastWatchedContents.set(key, content);
          changed = true;
        }
      }
      const volumes = options.volumeOutlineDrafts.value;
      for (const key in volumes) {
        const draft = volumes[key];
        if (!draft) continue;
        const vKey = `\u0001v:${key}`;
        activeCount += 1;
        const content = draft.content;
        if (lastWatchedContents.get(vKey) !== content) {
          lastWatchedContents.set(vKey, content);
          changed = true;
        }
      }
      const plots = options.plotPointSummaryDrafts.value;
      for (const key in plots) {
        const draft = plots[key];
        if (!draft) continue;
        const pKey = `\u0001p:${key}`;
        activeCount += 1;
        const content = draft.content;
        if (lastWatchedContents.get(pKey) !== content) {
          lastWatchedContents.set(pKey, content);
          changed = true;
        }
      }
      if (
        activeCount !== lastWatchedContents.size ||
        bookId !== lastWatchedBookId
      ) {
        lastWatchedBookId = bookId;
        lastWatchedContents.clear();
        for (const key in docs) {
          const state = docs[key];
          if (state && state.loaded && key.startsWith(prefix)) {
            lastWatchedContents.set(key, state.content);
          }
        }
        for (const key in volumes) {
          const draft = volumes[key];
          if (draft) lastWatchedContents.set(`\u0001v:${key}`, draft.content);
        }
        for (const key in plots) {
          const draft = plots[key];
          if (draft) lastWatchedContents.set(`\u0001p:${key}`, draft.content);
        }
        changed = true;
      }
      if (changed) dirtyWatchGeneration += 1;
      return dirtyWatchGeneration;
    },
    () => {
      scheduleAutoSave();
    },
    { immediate: true }
  );

  watch(
    () =>
      [
        props.autoSaveEnabled,
        props.locked,
        options.isComposing?.value
      ] as const,
    scheduleAutoSave,
    { flush: "sync" }
  );

  watch(
    () => props.bookId,
    () => {
      heldSelectionFile.value = null;
    },
    { flush: "sync" }
  );

  watch(
    () =>
      [
        props.bookId,
        options.currentSelectionFile.value?.file.id,
        currentState.value?.loaded,
        currentState.value?.content,
        currentState.value?.loading
      ] as const,
    () => {
      const target = options.currentSelectionFile.value;
      if (!target) {
        heldSelectionFile.value = null;
        return;
      }
      const state = documentStates.value[stateKey(target.file.id)];
      if (state?.loaded || Boolean(state?.content)) {
        heldSelectionFile.value = target;
        return;
      }
      const held = heldSelectionFile.value;
      if (held) {
        const heldState = documentStates.value[stateKey(held.file.id)];
        if (heldState?.loaded || Boolean(heldState?.content)) {
          return;
        }
      }
      heldSelectionFile.value = target;
    },
    { immediate: true, flush: "sync" }
  );

  watch(
    () =>
      [
        props.bookId,
        props.selection?.key,
        options.currentIsWorldbuildingList.value,
        (props.selection?.worldbuildingItems ?? [])
          .map(({ id }) => id)
          .join("\u0000")
      ] as const,
    () => {
      if (options.currentIsWorldbuildingList.value) {
        selectionPrefetchRequest += 1;
        void prefetchWorldbuildingSelectionFiles();
        return;
      }
      worldbuildingPrefetchRequest += 1;
      documentLoadQueue.cancelPrefetch();
    },
    { immediate: true }
  );

  watch(
    () =>
      [
        props.bookId,
        props.selection?.key,
        props.selection?.characterId ?? null,
        props.selection?.files.map(({ file }) => file.id).join("\u0000") ?? ""
      ] as const,
    () => {
      if (options.currentIsWorldbuildingList.value) return;
      cancelSelectionPrefetch();
      if (selectionPrefetchDelayMs <= 0) {
        void prefetchActiveSelectionFiles();
        return;
      }
      const scheduledBookId = props.bookId;
      const scheduledKey = props.selection?.key;
      selectionPrefetchTimer = setTimeout(() => {
        selectionPrefetchTimer = undefined;
        if (
          disposed ||
          options.currentIsWorldbuildingList.value ||
          props.bookId !== scheduledBookId ||
          props.selection?.key !== scheduledKey
        ) {
          return;
        }
        void prefetchActiveSelectionFiles();
      }, selectionPrefetchDelayMs);
    },
    { immediate: true }
  );

  watch(
    [
      () => props.bookId,
      () => {
        const file = options.currentSelectionFile.value?.file;
        const chapter = props.selection?.key.startsWith("chapter:");
        return file &&
          (!chapter ||
            (!options.pendingFileId?.value && currentState.value?.loaded))
          ? file.id
          : null;
      }
    ],
    ([bookId, fileId]) =>
      emit("contextChange", fileId ? { bookId, fileId } : null),
    { immediate: true }
  );

  watch(
    () =>
      [
        props.bookId,
        options.currentSelectionFile.value?.file.id,
        options.currentSelectionFile.value?.file.updatedAt
      ] as const,
    () => {
      const selectedFile = options.currentSelectionFile.value;
      const snapshot = pendingSaveViewport;
      const selectedKey = selectedFile
        ? stateKey(selectedFile.file.id)
        : undefined;
      if (selectedKey) touchDocumentAccess(selectedKey);
      const requestBefore = selectedKey
        ? requestClockByFile.get(selectedKey)
        : undefined;
      void loadSelectedDocument().finally(() => {
        if (!snapshot || pendingSaveViewport !== snapshot) return;
        pendingSaveViewport = null;
        // Only a disk reload replaces the textarea. The post-save refresh
        // usually skips it, and the editor stays writable meanwhile, so
        // restoring the save-time caret would rewind text typed since then.
        if (
          selectedKey &&
          requestClockByFile.get(selectedKey) !== requestBefore
        ) {
          void restoreCurrentEditorViewport(snapshot);
        }
      });
    },
    { immediate: true }
  );

  onBeforeUnmount(() => {
    disposed = true;
    deferredSelectedReload = null;
    cancelSelectionPrefetch();
    documentLoadQueue.dispose();
    cancelAutoSave();
    for (const unsubscribe of syncSubscriptions.values()) {
      unsubscribe();
    }
    syncSubscriptions.clear();
    worldbuildingPrefetchRequest += 1;
    requestClockByFile.clear();
    inflightDocumentLoads.clear();
    documentAccessOrder.clear();
  });

  watch(
    () => options.isComposing?.value,
    (composing) => {
      if (composing || !deferredSelectedReload) return;
      const deferred = deferredSelectedReload;
      deferredSelectedReload = null;
      // Let compositionend publish committed text before deciding whether a
      // refreshed disk read is still safe for this document's dirty draft.
      void nextTick(() => {
        if (
          disposed ||
          props.bookId !== deferred.bookId ||
          options.currentSelectionFile.value?.file.id !== deferred.fileId
        )
          return;
        return loadSelectedDocument(deferred.force);
      });
    },
    { flush: "sync" }
  );

  return {
    heldSelectionFile,
    workspaceSavePending,
    manualSaving,
    currentState,
    isDocumentSwitchPending,
    displayDocumentState,
    showEditorLoading,
    showEditorLoadError,
    stateKey,
    replaceDocumentState,
    loadWorkspaceDocument,
    loadSelectedDocument,
    prefetchWorldbuildingSelectionFiles,
    prefetchActiveSelectionFiles,
    ensureDocumentsLoaded,
    saveDocumentState,
    saveCurrentDocument,
    saveAllChanges,
    notifyContentEdited
  };
}
