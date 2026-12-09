import { createScopedTranslator } from "../i18n";
import { onBeforeUnmount, onMounted, type ComputedRef, type Ref } from "vue";
import type {
  LongFileId,
  LongWorkspaceFileReference
} from "@deepwrite/contracts";
import { uiMessage } from "../ui-feedback";
import { isEditableLongFile } from "../types/longWorkspace";
import { optionalUiStorage } from "../utils/uiStorage";

const t = createScopedTranslator("workspace.longEditorRecovery");

export const RECOVERY_STORAGE_PREFIX = "deepwrite:long-editor-recovery:v1:";
export const RECOVERY_BEFOREUNLOAD_INDEX_KEY =
  "deepwrite:long-editor-recovery:dirty-index:v1";
export const RECOVERY_WRITE_DEBOUNCE_MS = 1200;
export const RECOVERY_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const RECOVERY_SYNC_MAX_RECORD_CHARACTERS = 256 * 1024;
export const RECOVERY_MAX_RECORD_CHARACTERS = 4 * 1024 * 1024;
export const RECOVERY_CLOCK_SKEW_MS = 5 * 60 * 1000;

const IDB_NAME = "deepwrite-long-editor-recovery";
const IDB_VERSION = 1;
const IDB_STORE = "records";

export interface LongEditorRecoveryRecord {
  schemaVersion: 2 | 3;
  bookId: string;
  fileId: LongFileId;
  filePath: string;
  content: string;
  savedContent?: string;
  timestamp: number;
}

export interface LongEditorRecoveryIndexEntry {
  bookId: string;
  fileId: LongFileId;
  filePath: string;
  contentLength: number;
}

export interface LongEditorRecoveryDirtyIndex {
  schemaVersion: 1;
  updatedAt: number;
  entries: LongEditorRecoveryIndexEntry[];
}

export interface LongEditorRecoveryAsyncStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface LongEditorRecoverableDocumentState {
  bookId: string;
  file: LongWorkspaceFileReference;
  content: string;
  savedContent: string;
  loaded: boolean;
}

function createIndexedDbRecoveryStore(): LongEditorRecoveryAsyncStore | null {
  const idb =
    typeof globalThis !== "undefined" && "indexedDB" in globalThis
      ? globalThis.indexedDB
      : undefined;
  if (!idb || typeof idb.open !== "function") return null;

  let dbPromise: Promise<IDBDatabase> | null = null;

  function openDb(): Promise<IDBDatabase> {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      try {
        const request = idb!.open(IDB_NAME, IDB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => {
          dbPromise = null;
          reject(request.error ?? new Error("Failed to open recovery DB."));
        };
      } catch (error) {
        dbPromise = null;
        reject(error);
      }
    });
    return dbPromise;
  }

  return {
    async get(key) {
      const db = await openDb();
      return new Promise<string | null>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readonly");
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = () =>
          resolve(typeof req.result === "string" ? req.result : null);
        req.onerror = () => reject(req.error);
      });
    },
    async set(key, value) {
      const db = await openDb();
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    },
    async remove(key) {
      const db = await openDb();
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    }
  };
}

// A remounted editor can still share a recovery key with an unfinished write.
const recoveryQueues = new Map<
  string,
  { pending: Promise<void>; syncRevision: number }
>();

function queueRecoveryMutation(
  storageKey: string,
  mutate: (syncUnchanged: () => boolean) => Promise<void>
): void {
  const queue = recoveryQueues.get(storageKey) ?? {
    pending: Promise.resolve(),
    syncRevision: 0
  };
  const { syncRevision } = queue;
  const pending = queue.pending
    .then(() => mutate(() => queue.syncRevision === syncRevision))
    .catch(() => undefined);
  queue.pending = pending;
  recoveryQueues.set(storageKey, queue);
  void pending.then(() => {
    if (queue.pending === pending) recoveryQueues.delete(storageKey);
  });
}

export function useLongEditorRecovery(options: {
  documentStates: Ref<Record<string, LongEditorRecoverableDocumentState>>;
  hasUnsavedChanges: ComputedRef<boolean>;
  asyncStore?: LongEditorRecoveryAsyncStore | null;
  syncMaxCharacters?: number;
}): {
  recoveryStorageKey: (bookId: string, fileId: string) => string;
  resolveRecoveryStorage: () => Storage | null;
  cancelRecoveryWrite: (key: string) => void;
  clearRecoveryRecordForKey: (
    key: string,
    bookId: string,
    fileId: string
  ) => void;
  parseStoredRecovery: (
    raw: string,
    expectedBookId: string,
    expectedFileId: LongFileId
  ) => LongEditorRecoveryRecord | null;
  readRecoveryRecord: (
    bookId: string,
    fileId: LongFileId
  ) => LongEditorRecoveryRecord | null;
  readRecoveryRecordAsync: (
    bookId: string,
    fileId: LongFileId
  ) => Promise<LongEditorRecoveryRecord | null>;
  readRecoveryRecordBestEffort: (
    bookId: string,
    fileId: LongFileId
  ) =>
    LongEditorRecoveryRecord | null | Promise<LongEditorRecoveryRecord | null>;
  persistRecoveryForKey: (key: string) => void;
  scheduleRecoveryWrite: (key: string) => void;
  flushAllRecoveryRecords: () => void;
  writeLightweightBeforeUnloadIndex: () => void;
  handleBeforeUnload: (event: BeforeUnloadEvent) => void;
} {
  const recoveryWriteTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const recoveryWriteWarningKeys = new Set<string>();
  const syncMaxCharacters =
    options.syncMaxCharacters ?? RECOVERY_SYNC_MAX_RECORD_CHARACTERS;
  const asyncStore =
    options.asyncStore !== undefined
      ? options.asyncStore
      : createIndexedDbRecoveryStore();

  function recoveryStorageKey(bookId: string, fileId: string): string {
    return `${RECOVERY_STORAGE_PREFIX}${encodeURIComponent(bookId)}:${encodeURIComponent(fileId)}`;
  }

  function resolveRecoveryStorage(): Storage | null {
    try {
      return optionalUiStorage();
    } catch {
      return null;
    }
  }

  function cancelRecoveryWrite(key: string): void {
    const timer = recoveryWriteTimers.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      recoveryWriteTimers.delete(key);
    }
  }

  function removeSyncRecovery(storageKey: string): void {
    try {
      resolveRecoveryStorage()?.removeItem(storageKey);
    } catch {
      // A disabled or unavailable localStorage must never break the editor.
    }
  }

  function removeAsyncRecovery(storageKey: string): void {
    if (!asyncStore) return;
    const queue = recoveryQueues.get(storageKey);
    if (queue) queue.syncRevision++;
    queueRecoveryMutation(storageKey, () => asyncStore.remove(storageKey));
  }

  function clearRecoveryRecordForKey(
    key: string,
    bookId: string,
    fileId: string
  ): void {
    cancelRecoveryWrite(key);
    const storageKey = recoveryStorageKey(bookId, fileId);
    removeSyncRecovery(storageKey);
    removeAsyncRecovery(storageKey);
    recoveryWriteWarningKeys.delete(key);
  }

  function parseStoredRecovery(
    raw: string,
    expectedBookId: string,
    expectedFileId: LongFileId
  ): LongEditorRecoveryRecord | null {
    if (raw.length > RECOVERY_MAX_RECORD_CHARACTERS) return null;
    try {
      const value = JSON.parse(raw) as Partial<
        Omit<LongEditorRecoveryRecord, "schemaVersion">
      > & { schemaVersion?: number };
      const now = Date.now();
      const isLegacySchema =
        value.schemaVersion === 1 || value.schemaVersion === 2;
      const isSlimSchema = value.schemaVersion === 3;
      if (
        (!isLegacySchema && !isSlimSchema) ||
        value.bookId !== expectedBookId ||
        value.fileId !== expectedFileId ||
        typeof value.filePath !== "string" ||
        value.filePath.length > 4096 ||
        typeof value.content !== "string" ||
        (isLegacySchema && typeof value.savedContent !== "string") ||
        (isSlimSchema &&
          value.savedContent !== undefined &&
          typeof value.savedContent !== "string") ||
        typeof value.timestamp !== "number" ||
        !Number.isFinite(value.timestamp) ||
        value.timestamp <= 0 ||
        value.timestamp > now + RECOVERY_CLOCK_SKEW_MS ||
        now - value.timestamp > RECOVERY_MAX_AGE_MS
      ) {
        return null;
      }
      return {
        schemaVersion: isSlimSchema ? 3 : 2,
        bookId: value.bookId,
        fileId: value.fileId,
        filePath: value.filePath,
        content: value.content,
        ...(value.savedContent !== undefined
          ? { savedContent: value.savedContent }
          : {}),
        timestamp: value.timestamp
      };
    } catch {
      return null;
    }
  }

  function readRecoveryRecord(
    bookId: string,
    fileId: LongFileId
  ): LongEditorRecoveryRecord | null {
    const storage = resolveRecoveryStorage();
    if (!storage) return null;
    const storageKey = recoveryStorageKey(bookId, fileId);
    try {
      const raw = storage.getItem(storageKey);
      if (raw === null) return null;
      const record = parseStoredRecovery(raw, bookId, fileId);
      if (record) return record;
      storage.removeItem(storageKey);
    } catch {
      // Corrupt or inaccessible recovery state is ignored without blocking load.
    }
    return null;
  }

  async function readRecoveryRecordAsync(
    bookId: string,
    fileId: LongFileId
  ): Promise<LongEditorRecoveryRecord | null> {
    if (!asyncStore) return readRecoveryRecord(bookId, fileId);
    const storageKey = recoveryStorageKey(bookId, fileId);
    await recoveryQueues.get(storageKey)?.pending;
    try {
      const raw = await asyncStore.get(storageKey);
      const syncRecord = readRecoveryRecord(bookId, fileId);
      if (raw === null) return syncRecord;
      const asyncRecord = parseStoredRecovery(raw, bookId, fileId);
      if (!asyncRecord) {
        // A concurrent edit may already have replaced this invalid value.
        return syncRecord;
      }
      if (!syncRecord || asyncRecord.timestamp > syncRecord.timestamp) {
        return asyncRecord;
      }
      return syncRecord;
    } catch {
      return readRecoveryRecord(bookId, fileId);
    }
  }

  function readRecoveryRecordBestEffort(
    bookId: string,
    fileId: LongFileId
  ):
    LongEditorRecoveryRecord | null | Promise<LongEditorRecoveryRecord | null> {
    if (!asyncStore) return readRecoveryRecord(bookId, fileId);
    return readRecoveryRecordAsync(bookId, fileId);
  }

  function warnRecoveryWriteFailure(key: string, message: string): void {
    if (recoveryWriteWarningKeys.has(key)) return;
    recoveryWriteWarningKeys.add(key);
    uiMessage.warning(message);
  }

  function persistRecoveryForKey(key: string): void {
    cancelRecoveryWrite(key);
    const state = options.documentStates.value[key];
    if (!state || !state.loaded || !isEditableLongFile(state.file)) return;
    if (state.content === state.savedContent) {
      clearRecoveryRecordForKey(key, state.bookId, state.file.id);
      return;
    }

    const record: LongEditorRecoveryRecord = {
      schemaVersion: 3,
      bookId: state.bookId,
      fileId: state.file.id,
      filePath: state.file.path,
      content: state.content,
      timestamp: Date.now()
    };
    if (state.content.length > RECOVERY_MAX_RECORD_CHARACTERS - 16 * 1024) {
      warnRecoveryWriteFailure(key, t("thisNovelFileIsTooLargeToSaveA"));
      return;
    }
    const serialized = JSON.stringify(record);
    if (serialized.length > RECOVERY_MAX_RECORD_CHARACTERS) {
      warnRecoveryWriteFailure(key, t("thisNovelFileIsTooLargeToSaveA"));
      return;
    }

    const storageKey = recoveryStorageKey(state.bookId, state.file.id);
    if (
      state.content.length > syncMaxCharacters - 4 * 1024 ||
      serialized.length > syncMaxCharacters
    ) {
      if (!asyncStore) {
        warnRecoveryWriteFailure(key, t("thisNovelFileIsTooLargeToSaveA"));
        return;
      }
      queueRecoveryMutation(storageKey, async (syncUnchanged) => {
        try {
          await asyncStore.set(storageKey, serialized);
          if (syncUnchanged()) {
            removeSyncRecovery(storageKey);
            recoveryWriteWarningKeys.delete(key);
          }
        } catch {
          if (syncUnchanged()) {
            warnRecoveryWriteFailure(
              key,
              t("failedToSaveTheNovelRecoveryCopySaveThe")
            );
          }
        }
      });
      return;
    }

    const storage = resolveRecoveryStorage();
    if (!storage) {
      warnRecoveryWriteFailure(
        key,
        t("localStorageIsUnavailableANovelRecoveryCopyCannot")
      );
      return;
    }
    try {
      storage.setItem(storageKey, serialized);
      removeAsyncRecovery(storageKey);
      recoveryWriteWarningKeys.delete(key);
    } catch {
      warnRecoveryWriteFailure(
        key,
        t("failedToSaveTheNovelRecoveryCopySaveThe")
      );
    }
  }

  function scheduleRecoveryWrite(key: string): void {
    cancelRecoveryWrite(key);
    recoveryWriteTimers.set(
      key,
      setTimeout(() => {
        recoveryWriteTimers.delete(key);
        persistRecoveryForKey(key);
      }, RECOVERY_WRITE_DEBOUNCE_MS)
    );
  }

  function flushAllRecoveryRecords(): void {
    for (const key of Object.keys(options.documentStates.value)) {
      const state = options.documentStates.value[key];
      if (
        state?.loaded &&
        isEditableLongFile(state.file) &&
        state.content !== state.savedContent
      ) {
        persistRecoveryForKey(key);
      }
    }
  }

  /** Persists only a compact dirty-document index so beforeunload never blocks the main thread. */
  function writeLightweightBeforeUnloadIndex(): void {
    const storage = resolveRecoveryStorage();
    if (!storage) return;
    const entries: LongEditorRecoveryIndexEntry[] = [];
    for (const key of Object.keys(options.documentStates.value)) {
      const state = options.documentStates.value[key];
      if (
        state?.loaded &&
        isEditableLongFile(state.file) &&
        state.content !== state.savedContent
      ) {
        entries.push({
          bookId: state.bookId,
          fileId: state.file.id,
          filePath: state.file.path,
          contentLength: state.content.length
        });
      }
    }
    try {
      if (entries.length === 0) {
        storage.removeItem(RECOVERY_BEFOREUNLOAD_INDEX_KEY);
      } else {
        const index: LongEditorRecoveryDirtyIndex = {
          schemaVersion: 1,
          updatedAt: Date.now(),
          entries
        };
        storage.setItem(RECOVERY_BEFOREUNLOAD_INDEX_KEY, JSON.stringify(index));
      }
    } catch {
      // Never block or throw inside beforeunload.
    }
  }

  function handleBeforeUnload(event: BeforeUnloadEvent): void {
    writeLightweightBeforeUnloadIndex();
    if (!options.hasUnsavedChanges.value) return;
    event.preventDefault();
    event.returnValue = "";
  }

  onMounted(() => {
    window.addEventListener("beforeunload", handleBeforeUnload);
  });
  onBeforeUnmount(() => {
    flushAllRecoveryRecords();
    for (const key of [...recoveryWriteTimers.keys()]) {
      cancelRecoveryWrite(key);
    }
    window.removeEventListener("beforeunload", handleBeforeUnload);
  });

  return {
    recoveryStorageKey,
    resolveRecoveryStorage,
    cancelRecoveryWrite,
    clearRecoveryRecordForKey,
    parseStoredRecovery,
    readRecoveryRecord,
    readRecoveryRecordAsync,
    readRecoveryRecordBestEffort,
    persistRecoveryForKey,
    scheduleRecoveryWrite,
    flushAllRecoveryRecords,
    writeLightweightBeforeUnloadIndex,
    handleBeforeUnload
  };
}
