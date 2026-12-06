import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { createId } from "@deepwrite/shared";
import type {
  LongReadDocumentResult,
  LongWorkspaceFileReference,
  LongWriteDocumentResult,
  MysteryBookSummary,
  RendererBeforeCloseContext
} from "@deepwrite/contracts";
import { deepwriteApi } from "../api/deepwrite";
import { createScopedTranslator } from "../i18n";
import { formatError, getErrorCode } from "../i18n/errors";
import { uiConfirmChoice } from "../ui-confirm";
import { uiMessage } from "../ui-feedback";
import { resolveWorkspaceDocumentTitle } from "../utils/fixedWorkspaceDocumentTitle";
import type { EditorDraftState, WorkspaceDocument } from "../types/workspace";
import { resolveLongWorkspaceApi } from "../types/longWorkspace";
import type { FloatingDocumentWindow } from "./floatingDocuments";
import {
  floatingDocumentSync,
  longSyncKey,
  mysterySyncKey,
  type FloatingDocumentSync
} from "./floatingDocumentSync";
import type { EditorCompositionChange } from "./useEditorComposition";
import type {
  FloatingCloseResult,
  FloatingDocumentInitialSeed,
  FloatingSaveResult
} from "./useFloatingDocuments";

const AUTO_SAVE_DELAY_MS = 800;
const LONG_READ_PAGE_CHARACTERS = 256 * 1024;

export interface FloatingCatalogHostPort {
  getDocument(documentId: string): WorkspaceDocument | undefined;
  getDraft(documentId: string): EditorDraftState | undefined;
  isSaving(documentId: string): boolean;
  isLocked(document: WorkspaceDocument): boolean;
  ensureLoaded(document: WorkspaceDocument): Promise<WorkspaceDocument>;
  onLiveChange(payload: { id: string; title: string; content: string }): void;
  onCompositionChange(change: EditorCompositionChange): void;
  saveNow(payload: {
    id: string;
    title: string;
    content: string;
  }): Promise<void>;
  drainSaves(): Promise<void>;
  discardDraft(documentId: string): void;
  isConflicted(documentId: string): boolean;
  flushAutoSave(documentId: string): Promise<void>;
}

export interface FloatingLongHostPort {
  isBookLocked(bookId: string): boolean;
  onDocumentSaved(result: LongWriteDocumentResult): Promise<void>;
}

export interface FloatingMysteryHostPort {
  isBookLocked(bookId: string): boolean;
  onDocumentSaved(bookId: string, summary?: MysteryBookSummary): Promise<void>;
}

export interface UseFloatingDocumentSessionOptions {
  window: () => FloatingDocumentWindow;
  autoSaveEnabled: () => boolean;
  initialSeed?: FloatingDocumentInitialSeed | undefined;
  catalogHost: FloatingCatalogHostPort;
  longHost: FloatingLongHostPort;
  mysteryHost: FloatingMysteryHostPort;
  isComposing: () => boolean;
  onExternalContentReplaced: () => void;
  sync?: FloatingDocumentSync | undefined;
}

export function useFloatingDocumentSession(
  options: UseFloatingDocumentSessionOptions
) {
  const t = createScopedTranslator("components.floatingDocument");
  const sync = options.sync ?? floatingDocumentSync;
  const senderId = createId("float-session");
  const win = options.window();
  const source = win.source;

  const localContent = ref(options.initialSeed?.content ?? "");
  const savedContent = ref(
    options.initialSeed?.savedContent ?? options.initialSeed?.content ?? ""
  );
  const loaded = ref(
    source.kind === "catalog" ? true : Boolean(options.initialSeed?.loaded)
  );
  const removedDraft = ref<"retained" | "discarded">();
  let lastCatalogDraft: EditorDraftState | undefined;
  const loading = ref(false);
  const saving = ref(false);
  const loadError = ref<string | null>(null);
  const currentLongFile = ref<LongWorkspaceFileReference | undefined>(
    options.initialSeed?.file
  );
  const mysteryRevision = ref<string | undefined>(
    options.initialSeed?.revision
  );

  let disposed = false;
  let autoSaveTimer: ReturnType<typeof setTimeout> | undefined;
  let activePersistPromise: Promise<FloatingSaveResult> | null = null;
  let pendingClose: Promise<FloatingCloseResult> | undefined;
  let unsubscribeSync: (() => void) | undefined;

  const catalogDocument = computed(() =>
    source.kind === "catalog"
      ? options.catalogHost.getDocument(source.documentId)
      : undefined
  );
  const catalogDraft = computed(() =>
    source.kind === "catalog"
      ? options.catalogHost.getDraft(source.documentId)
      : undefined
  );

  const displayTitle = computed(() => {
    const currentWin = options.window();
    if (source.kind === "catalog") {
      const doc = catalogDocument.value;
      if (doc) {
        return (
          resolveWorkspaceDocumentTitle(doc, catalogDraft.value?.title) ||
          t("untitled")
        );
      }
    }
    return currentWin.title || t("untitled");
  });

  const displaySubtitle = computed(() => {
    const currentWin = options.window();
    if (source.kind === "catalog") {
      const doc = catalogDocument.value;
      if (doc) {
        return doc.path.length > 1
          ? doc.path.slice(0, -1).join(" / ")
          : doc.eyebrow;
      }
    }
    return currentWin.subtitle;
  });

  const catalogResolvedContent = computed(() => {
    if (source.kind !== "catalog") return "";
    return (
      catalogDraft.value?.content ??
      catalogDocument.value?.content ??
      options.initialSeed?.content ??
      ""
    );
  });

  const isLocked = computed(() => {
    if (source.kind === "catalog") {
      const doc = catalogDocument.value;
      return !doc || options.catalogHost.isLocked(doc);
    }
    if (source.kind === "long") {
      return options.longHost.isBookLocked(source.bookId);
    }
    return options.mysteryHost.isBookLocked(source.bookId);
  });

  const effectiveReadOnly = computed(() => {
    const currentWin = options.window();
    return Boolean(
      removedDraft.value ||
      currentWin.readOnly ||
      isLocked.value ||
      loading.value ||
      !loaded.value ||
      Boolean(loadError.value)
    );
  });

  const isDirty = computed(() => {
    if (removedDraft.value) return removedDraft.value === "retained";
    if (source.kind === "catalog") {
      return Boolean(
        catalogDraft.value?.dirty ||
        (!catalogDocument.value &&
          (lastCatalogDraft || localContent.value !== savedContent.value))
      );
    }
    return loaded.value && localContent.value !== savedContent.value;
  });

  const isSaving = computed(() => {
    if (source.kind === "catalog") {
      return options.catalogHost.isSaving(source.documentId);
    }
    return saving.value;
  });

  function cancelAutoSave(): void {
    if (autoSaveTimer !== undefined) {
      clearTimeout(autoSaveTimer);
      autoSaveTimer = undefined;
    }
  }

  function scheduleAutoSave(): void {
    cancelAutoSave();
    if (
      disposed ||
      source.kind === "catalog" ||
      !options.autoSaveEnabled() ||
      effectiveReadOnly.value ||
      options.isComposing() ||
      !isDirty.value
    ) {
      return;
    }
    autoSaveTimer = setTimeout(() => {
      autoSaveTimer = undefined;
      void persistDocument(false);
    }, AUTO_SAVE_DELAY_MS);
  }

  function assertSameLongReadSnapshot(
    first: LongReadDocumentResult,
    next: LongReadDocumentResult
  ): void {
    if (
      first.file.id !== next.file.id ||
      first.file.updatedAt !== next.file.updatedAt ||
      first.totalCharacters !== next.totalCharacters
    ) {
      throw new Error(t("loadFailed"));
    }
  }

  async function loadLongFromDisk(): Promise<void> {
    if (source.kind !== "long") return;
    const api = resolveLongWorkspaceApi();
    if (!api) {
      loadError.value = t("loadFailed");
      return;
    }
    loading.value = true;
    loadError.value = null;
    try {
      let offset = 0;
      const chunks: string[] = [];
      let firstPage: LongReadDocumentResult | undefined;
      while (true) {
        const page = await api.readDocument({
          bookId: source.bookId,
          fileId: source.fileId,
          offset,
          maxCharacters: LONG_READ_PAGE_CHARACTERS
        });
        if (disposed || removedDraft.value) return;
        if (firstPage) {
          assertSameLongReadSnapshot(firstPage, page);
        } else {
          firstPage = page;
        }
        chunks.push(page.content);
        if (page.nextOffset === null) break;
        if (page.nextOffset <= offset) {
          throw new Error(t("loadFailed"));
        }
        offset = page.nextOffset;
      }
      if (!firstPage || disposed || removedDraft.value) return;
      const content = chunks.join("");
      const key = longSyncKey(source.bookId, source.fileId);
      const latestPeer = sync.getLongSnapshot(key);
      if (latestPeer?.loaded) {
        localContent.value = latestPeer.content;
        savedContent.value = latestPeer.savedContent;
        currentLongFile.value = latestPeer.file ?? firstPage.file;
      } else {
        localContent.value = content;
        savedContent.value = content;
        currentLongFile.value = firstPage.file;
        sync.publishLongLoaded({
          key,
          senderId,
          bookId: source.bookId,
          fileId: source.fileId,
          content,
          savedContent: content,
          file: firstPage.file
        });
      }
      loaded.value = true;
    } catch (error: unknown) {
      if (!disposed) {
        loadError.value = formatError(error, t("loadFailed"));
      }
    } finally {
      if (!disposed) loading.value = false;
    }
  }

  async function loadMysteryFromDisk(): Promise<void> {
    if (source.kind !== "mystery") return;
    const api = deepwriteApi()?.mystery;
    if (!api) {
      loadError.value = t("loadFailed");
      return;
    }
    loading.value = true;
    loadError.value = null;
    try {
      const read =
        source.target.kind === "agents_md"
          ? await api.readAgentsMd({ bookId: source.bookId })
          : await api.readDocument({
              bookId: source.bookId,
              target: { ...source.target }
            });
      if (disposed || removedDraft.value) return;
      const key = mysterySyncKey(source.bookId, source.target);
      const latestPeer = sync.getMysterySnapshot(key);
      if (latestPeer?.loaded && latestPeer.revision) {
        localContent.value = latestPeer.content;
        savedContent.value = latestPeer.savedContent;
        mysteryRevision.value = latestPeer.revision;
      } else {
        localContent.value = read.content;
        savedContent.value = read.content;
        mysteryRevision.value = read.revision;
        sync.publishMysteryLoaded({
          key,
          senderId,
          bookId: source.bookId,
          target: source.target,
          content: read.content,
          savedContent: read.content,
          revision: read.revision
        });
      }
      loaded.value = true;
    } catch (error: unknown) {
      if (!disposed) {
        loadError.value = formatError(error, t("loadFailed"));
      }
    } finally {
      if (!disposed) loading.value = false;
    }
  }

  async function ensureLoaded(): Promise<void> {
    if (source.kind === "catalog") {
      const doc = catalogDocument.value;
      if (!doc) return;
      if (doc.catalogContentLoaded === false) {
        loading.value = true;
        loadError.value = null;
        try {
          const loadedDoc = await options.catalogHost.ensureLoaded(doc);
          if (!disposed && !removedDraft.value) {
            localContent.value =
              catalogDraft.value?.content ?? loadedDoc.content;
            loaded.value = true;
          }
        } catch (error: unknown) {
          if (!disposed) {
            loadError.value = formatError(error, t("loadFailed"));
          }
        } finally {
          if (!disposed) loading.value = false;
        }
      } else {
        localContent.value = catalogResolvedContent.value;
        loaded.value = true;
      }
      return;
    }

    if (source.kind === "long") {
      const key = longSyncKey(source.bookId, source.fileId);
      const snapshot = sync.getLongSnapshot(key);
      if (snapshot?.loaded) {
        localContent.value = snapshot.content;
        savedContent.value = snapshot.savedContent;
        currentLongFile.value = snapshot.file ?? currentLongFile.value;
        loaded.value = true;
        return;
      }
      if (options.initialSeed?.loaded) {
        loaded.value = true;
        sync.publishLongLoaded({
          key,
          senderId,
          bookId: source.bookId,
          fileId: source.fileId,
          content: localContent.value,
          savedContent: savedContent.value,
          file: currentLongFile.value
        });
        return;
      }
      await loadLongFromDisk();
      return;
    }

    const key = mysterySyncKey(source.bookId, source.target);
    const snapshot = sync.getMysterySnapshot(key);
    if (snapshot?.loaded && snapshot.revision) {
      localContent.value = snapshot.content;
      savedContent.value = snapshot.savedContent;
      mysteryRevision.value = snapshot.revision;
      loaded.value = true;
      return;
    }
    if (options.initialSeed?.loaded && options.initialSeed.revision) {
      loaded.value = true;
      sync.publishMysteryLoaded({
        key,
        senderId,
        bookId: source.bookId,
        target: source.target,
        content: localContent.value,
        savedContent: savedContent.value,
        revision: options.initialSeed.revision
      });
      return;
    }
    await loadMysteryFromDisk();
  }

  async function persistLongDocument(
    announceSuccess: boolean
  ): Promise<FloatingSaveResult> {
    if (source.kind !== "long") return "failed";
    if (disposed || effectiveReadOnly.value || options.isComposing()) {
      return "failed";
    }
    if (!isDirty.value) return "saved";
    const api = resolveLongWorkspaceApi();
    if (!api) return "failed";
    cancelAutoSave();
    const key = longSyncKey(source.bookId, source.fileId);
    const submittedContent = localContent.value;
    saving.value = true;
    try {
      let writtenResult: LongWriteDocumentResult | undefined;
      let skipped = false;
      await sync.serializeLongWrite(key, async () => {
        if (removedDraft.value) return;
        const latestSync = sync.getLongSnapshot(key);
        const latestSaved = latestSync?.savedContent ?? savedContent.value;
        if (submittedContent === latestSaved) {
          savedContent.value = latestSaved;
          if (latestSync?.file) currentLongFile.value = latestSync.file;
          skipped = true;
          return;
        }
        const result = await api.writeDocument({
          bookId: source.bookId,
          fileId: source.fileId,
          content: submittedContent
        });
        writtenResult = result;
        savedContent.value = submittedContent;
        currentLongFile.value = result.file;
        sync.publishLongSaved({
          key,
          senderId,
          bookId: source.bookId,
          fileId: source.fileId,
          content: submittedContent,
          result
        });
      });
      if (writtenResult) {
        await options.longHost.onDocumentSaved(writtenResult);
      }
      if (announceSuccess && !skipped) {
        uiMessage.success(t("saveSuccess", { title: displayTitle.value }));
      }
      if (isDirty.value) {
        scheduleAutoSave();
        return "changed";
      }
      return "saved";
    } catch (error: unknown) {
      uiMessage.error(formatError(error, t("saveFailed")));
      return "failed";
    } finally {
      saving.value = false;
    }
  }

  async function persistMysteryDocument(
    announceSuccess: boolean
  ): Promise<FloatingSaveResult> {
    if (source.kind !== "mystery") return "failed";
    if (disposed || effectiveReadOnly.value || options.isComposing()) {
      return "failed";
    }
    if (!isDirty.value) return "saved";
    const api = deepwriteApi()?.mystery;
    if (!api || mysteryRevision.value === undefined) return "failed";
    cancelAutoSave();
    const key = mysterySyncKey(source.bookId, source.target);
    const submittedContent = localContent.value;
    saving.value = true;
    try {
      let savedSummary: MysteryBookSummary | undefined;
      let didWrite = false;
      await sync.serializeMysteryWrite(key, async () => {
        if (removedDraft.value) return;
        const latestSync = sync.getMysterySnapshot(key);
        const latestSaved = latestSync?.savedContent ?? savedContent.value;
        const latestRevision = latestSync?.revision || mysteryRevision.value;
        if (!latestRevision) return;
        if (submittedContent === latestSaved) {
          savedContent.value = latestSaved;
          mysteryRevision.value = latestRevision;
          return;
        }
        const input = {
          bookId: source.bookId,
          content: submittedContent,
          expectedRevision: latestRevision
        };
        const result =
          source.target.kind === "agents_md"
            ? await api.writeAgentsMd(input)
            : await api.writeDocument({
                ...input,
                target: { ...source.target }
              });
        mysteryRevision.value = result.revision;
        savedContent.value = submittedContent;
        savedSummary = "summary" in result ? result.summary : undefined;
        didWrite = true;
        sync.publishMysterySaved({
          key,
          senderId,
          bookId: source.bookId,
          target: source.target,
          content: submittedContent,
          revision: result.revision,
          summary: savedSummary
        });
      });
      if (didWrite) {
        await options.mysteryHost.onDocumentSaved(source.bookId, savedSummary);
      }
      if (announceSuccess && didWrite) {
        uiMessage.success(t("saveSuccess", { title: displayTitle.value }));
      }
      if (isDirty.value) {
        scheduleAutoSave();
        return "changed";
      }
      return "saved";
    } catch (error: unknown) {
      if (getErrorCode(error) === "mystery.conflict") {
        uiMessage.error(t("saveConflict"));
        return "conflict";
      }
      uiMessage.error(formatError(error, t("saveFailed")));
      return "failed";
    } finally {
      saving.value = false;
    }
  }

  async function persistCatalogDocument(
    announceSuccess: boolean
  ): Promise<FloatingSaveResult> {
    if (source.kind !== "catalog") return "failed";
    await options.catalogHost.drainSaves();
    if (!isDirty.value) return "saved";
    if (effectiveReadOnly.value || options.isComposing()) return "failed";
    if (announceSuccess || !options.autoSaveEnabled()) {
      await options.catalogHost.saveNow({
        id: source.documentId,
        title: catalogDraft.value?.title ?? displayTitle.value,
        content: catalogDraft.value?.content ?? localContent.value
      });
    } else {
      await options.catalogHost.flushAutoSave(source.documentId);
    }
    if (!isDirty.value) return "saved";
    return options.catalogHost.isConflicted(source.documentId)
      ? "conflict"
      : "failed";
  }

  function persistDocument(
    announceSuccess: boolean
  ): Promise<FloatingSaveResult> {
    if (activePersistPromise) return activePersistPromise;
    const persist =
      source.kind === "catalog"
        ? persistCatalogDocument
        : source.kind === "long"
          ? persistLongDocument
          : persistMysteryDocument;
    activePersistPromise = persist(announceSuccess).finally(() => {
      activePersistPromise = null;
    });
    return activePersistPromise;
  }

  function saveNow(): void {
    void persistDocument(true);
  }

  function hasPendingChanges(): boolean {
    return (
      isDirty.value ||
      options.isComposing() ||
      isSaving.value ||
      activePersistPromise !== null
    );
  }

  function retainDraftForRemovedSource(): boolean {
    if (removedDraft.value) return removedDraft.value === "retained";
    if (!hasPendingChanges()) return false;
    cancelAutoSave();
    const draft = catalogDraft.value ?? lastCatalogDraft;
    if (draft?.dirty) localContent.value = draft.content;
    removedDraft.value = "retained";
    return true;
  }

  async function prepareToClose(
    context?: RendererBeforeCloseContext
  ): Promise<FloatingCloseResult> {
    if (context?.isCancelled()) return "cancelled";
    if (options.isComposing()) return "changed";
    cancelAutoSave();
    if (activePersistPromise) {
      const result = await activePersistPromise;
      if (result === "failed" || result === "conflict") return result;
    }
    if (source.kind === "catalog") await options.catalogHost.drainSaves();
    if (context?.isCancelled()) return "cancelled";
    if (!isDirty.value) return "saved";
    if (removedDraft.value === "retained") {
      const discard = await uiConfirmChoice(
        {
          message: t("removedDraft", { title: displayTitle.value }),
          confirmLabel: t("discard"),
          danger: true
        },
        context
      );
      if (discard !== "confirm" || context?.isCancelled()) return "cancelled";
      if (source.kind === "catalog" && !catalogDocument.value) {
        options.catalogHost.discardDraft(source.documentId);
      }
      localContent.value = savedContent.value;
      removedDraft.value = "discarded";
      return "discarded";
    }

    if (!options.autoSaveEnabled()) {
      const content = localContent.value;
      const draft = catalogDraft.value;
      const choice = await uiConfirmChoice(
        {
          message: t("closePrompt", { title: displayTitle.value }),
          confirmLabel: t("saveNow"),
          alternativeLabel: t("discard")
        },
        context
      );
      if (choice === "cancel" || disposed || context?.isCancelled())
        return "cancelled";
      if (removedDraft.value) return "changed";
      if (choice === "alternative") {
        // The decision covers the version shown when the question opened.
        if (
          options.isComposing() ||
          isSaving.value ||
          localContent.value !== content ||
          catalogDraft.value !== draft
        )
          return "changed";
        if (source.kind === "catalog") {
          options.catalogHost.discardDraft(source.documentId);
        } else {
          publishContent(savedContent.value);
          cancelAutoSave();
        }
        return "discarded";
      }
    }
    return persistDocument(false);
  }

  function flushBeforeClose(
    context?: RendererBeforeCloseContext
  ): Promise<FloatingCloseResult> {
    if (pendingClose && context) {
      // A standalone floating-document confirmation may already be open
      // when a hidden application's quit joins it.
      const pending = pendingClose;
      return context.reveal().then(() => pending);
    }
    pendingClose ??= prepareToClose(context)
      .then((result) => {
        if (result === "changed" || result === "failed")
          uiMessage.warning(t("closeBlocked"));
        return result;
      })
      .catch((error: unknown): FloatingCloseResult => {
        uiMessage.error(formatError(error, t("saveFailed")));
        return "failed";
      })
      .finally(() => {
        pendingClose = undefined;
      });
    return pendingClose;
  }

  function applyContentUpdate(nextContent: string): void {
    if (effectiveReadOnly.value || localContent.value === nextContent) return;
    publishContent(nextContent);
  }

  function publishContent(nextContent: string): void {
    localContent.value = nextContent;
    if (source.kind === "catalog") {
      if (!options.isComposing()) {
        options.catalogHost.onLiveChange({
          id: source.documentId,
          title: displayTitle.value,
          content: nextContent
        });
      }
      return;
    }
    if (source.kind === "long") {
      sync.publishLongLive({
        key: longSyncKey(source.bookId, source.fileId),
        senderId,
        bookId: source.bookId,
        fileId: source.fileId,
        content: nextContent
      });
      scheduleAutoSave();
      return;
    }
    sync.publishMysteryLive({
      key: mysterySyncKey(source.bookId, source.target),
      senderId,
      bookId: source.bookId,
      target: source.target,
      content: nextContent
    });
    scheduleAutoSave();
  }

  function handleCompositionChange(composing: boolean): void {
    if (source.kind === "catalog") {
      options.catalogHost.onCompositionChange({
        id: source.documentId,
        composing
      });
      return;
    }
    if (composing) {
      cancelAutoSave();
    } else if (options.autoSaveEnabled() && isDirty.value) {
      scheduleAutoSave();
    }
  }

  if (source.kind === "catalog") {
    // Catalog reconciliation can remove the document and its draft in the same tick.
    watch(
      catalogDraft,
      (draft) => {
        if (draft) lastCatalogDraft = draft.dirty ? draft : undefined;
      },
      { flush: "sync", immediate: true }
    );
    watch(
      [catalogResolvedContent, catalogDocument, catalogDraft],
      ([resolved, doc, draft]) => {
        if (removedDraft.value || !doc || options.isComposing()) return;
        lastCatalogDraft = draft?.dirty ? draft : undefined;
        savedContent.value = doc.content;
        if (localContent.value !== resolved) {
          localContent.value = resolved;
          options.onExternalContentReplaced();
        }
      },
      { immediate: true }
    );
  } else if (source.kind === "long") {
    unsubscribeSync = sync.subscribeLong(
      longSyncKey(source.bookId, source.fileId),
      senderId,
      (event) => {
        if (removedDraft.value) return;
        if (event.type === "live") {
          loaded.value = true;
          if (!options.isComposing() && localContent.value !== event.content) {
            localContent.value = event.content;
            options.onExternalContentReplaced();
          }
          scheduleAutoSave();
        } else if (event.type === "saved") {
          savedContent.value = event.content;
          if (event.result?.file) currentLongFile.value = event.result.file;
          if (!loaded.value) {
            loaded.value = true;
            localContent.value = event.content;
          }
          if (localContent.value === savedContent.value) {
            cancelAutoSave();
          }
        } else if (event.type === "loaded") {
          loaded.value = true;
          savedContent.value = event.savedContent;
          if (event.file) currentLongFile.value = event.file;
          if (!options.isComposing() && localContent.value !== event.content) {
            localContent.value = event.content;
            options.onExternalContentReplaced();
          }
        }
      }
    );
  } else {
    unsubscribeSync = sync.subscribeMystery(
      mysterySyncKey(source.bookId, source.target),
      senderId,
      (event) => {
        if (removedDraft.value) return;
        if (event.type === "live") {
          loaded.value = true;
          if (!options.isComposing() && localContent.value !== event.content) {
            localContent.value = event.content;
            options.onExternalContentReplaced();
          }
          scheduleAutoSave();
        } else if (event.type === "saved") {
          savedContent.value = event.content;
          mysteryRevision.value = event.revision;
          if (!loaded.value) {
            loaded.value = true;
            localContent.value = event.content;
          }
          if (localContent.value === savedContent.value) {
            cancelAutoSave();
          }
        } else if (event.type === "loaded") {
          loaded.value = true;
          savedContent.value = event.savedContent;
          mysteryRevision.value = event.revision;
          if (!options.isComposing() && localContent.value !== event.content) {
            localContent.value = event.content;
            options.onExternalContentReplaced();
          }
        }
      }
    );
  }

  watch(
    () => [options.autoSaveEnabled(), effectiveReadOnly.value] as const,
    ([autoSave]) => {
      if (!autoSave) {
        cancelAutoSave();
      } else {
        scheduleAutoSave();
      }
    }
  );

  onMounted(() => {
    void ensureLoaded();
  });

  onBeforeUnmount(() => {
    disposed = true;
    cancelAutoSave();
    unsubscribeSync?.();
    unsubscribeSync = undefined;
  });

  return {
    content: localContent,
    displayTitle,
    displaySubtitle,
    loaded,
    loading,
    loadError,
    effectiveReadOnly,
    isDirty,
    isSaving,
    reload: ensureLoaded,
    applyContentUpdate,
    handleCompositionChange,
    saveNow,
    hasPendingChanges,
    retainDraftForRemovedSource,
    flushBeforeClose
  };
}
