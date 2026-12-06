import { createScopedTranslator } from "../i18n";
import type { CatalogDraftRecovery } from "@deepwrite/contracts";
import { ref, watch, type Ref, type ShallowRef } from "vue";
import type { EditorDraftState } from "../types/workspace";
import {
  createDraftRecoveryClock,
  dirtyDraftRecovery,
  mergeRecoveredEditorDrafts
} from "../utils/draftRecoveryState";

const t = createScopedTranslator("workspace");

export interface DraftRecoverySaveOptions {
  incremental?: boolean;
  removedIds?: readonly string[];
}

export interface DraftRecoveryApi {
  loadDraftRecovery(): Promise<CatalogDraftRecovery>;
  saveDraftRecovery(
    drafts: CatalogDraftRecovery,
    options?: DraftRecoverySaveOptions
  ): Promise<void>;
}

export interface DraftRecoveryPersistenceOptions {
  drafts: ShallowRef<Record<string, EditorDraftState>>;
  api(): DraftRecoveryApi | undefined;
  warning(message: string): void;
  debounceMs?: number;
  now?: () => number;
}

export type DraftRecoveryPersistencePhase =
  "idle" | "loading" | "ready" | "failed" | "disposed";

export interface DraftRecoveryPersistence {
  phase: Ref<DraftRecoveryPersistencePhase>;
  recoveredCount: Ref<number>;
  load(): Promise<number>;
  flush(options?: { notify?: boolean; strict?: boolean }): Promise<void>;
  beforeUnload(event?: BeforeUnloadEvent): void;
  nextTimestamp(): string;
  dispose(): Promise<void>;
}

const DEFAULT_DEBOUNCE_MS = 800;

function sameRecoveryEntry(
  left: CatalogDraftRecovery[string] | undefined,
  right: CatalogDraftRecovery[string]
): boolean {
  return (
    left !== undefined &&
    left.title === right.title &&
    left.content === right.content &&
    left.recoveryUpdatedAt === right.recoveryUpdatedAt &&
    left.baseRevision === right.baseRevision &&
    left.baseProjectRevision === right.baseProjectRevision
  );
}

function loadWarning(error: unknown): string {
  return error instanceof Error
    ? t("draftRecoveryPersistence.failedToReadDraftRecoveryFile", {
        message: error.message
      })
    : t("draftRecoveryPersistence.theDraftRecoveryFileIsTemporarilyUnreadable");
}

/**
 * Owns draft-recovery loading, debounce, and serialized persistence.
 *
 * Writes remain closed until the Core snapshot has loaded successfully. This
 * prevents startup typing—or a temporary read failure—from overwriting a
 * recovery file that the renderer has not reconciled yet.
 */
export function useDraftRecoveryPersistence(
  options: DraftRecoveryPersistenceOptions
): DraftRecoveryPersistence {
  const phase = ref<DraftRecoveryPersistencePhase>("idle");
  const recoveredCount = ref(0);
  const clock = createDraftRecoveryClock(options.now);
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  let revision = 0;
  let persistedRevision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let loadGeneration = 0;
  let loadPromise: Promise<number> | null = null;
  let drainPromise: Promise<void> | null = null;
  let disposePromise: Promise<void> | null = null;
  let warningShown = false;
  let notifyPendingFailure = false;
  let lastFailedRevision = -1;
  let disposing = false;
  let disposed = false;
  const persistedDrafts = new Map<string, CatalogDraftRecovery[string]>();

  function cancelTimer(): void {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
  }

  function schedule(): void {
    if (phase.value !== "ready" || disposing || disposed) return;
    cancelTimer();
    timer = setTimeout(() => {
      timer = undefined;
      void flush();
    }, debounceMs);
  }

  const stopWatchingDrafts = watch(
    options.drafts,
    () => {
      revision += 1;
      schedule();
    },
    { flush: "sync" }
  );

  async function load(): Promise<number> {
    if (disposed) return recoveredCount.value;
    if (phase.value === "ready") return recoveredCount.value;
    if (loadPromise) return loadPromise;

    const generation = ++loadGeneration;
    phase.value = "loading";
    const operation = (async () => {
      const api = options.api();
      if (!api) {
        if (generation === loadGeneration && !disposed) {
          phase.value = "ready";
          recoveredCount.value = 0;
        }
        return 0;
      }

      try {
        const coreDrafts = await api.loadDraftRecovery();
        if (generation !== loadGeneration || disposing || disposed) {
          return recoveredCount.value;
        }

        const recoveredCoreDrafts = mergeRecoveredEditorDrafts(
          coreDrafts,
          {},
          clock
        );
        persistedDrafts.clear();
        for (const [id, entry] of Object.entries(coreDrafts)) {
          if (entry.dirty) {
            persistedDrafts.set(id, entry);
          }
        }
        const liveDrafts = dirtyDraftRecovery(options.drafts.value);
        const mergedDrafts = mergeRecoveredEditorDrafts(
          coreDrafts,
          liveDrafts,
          clock
        );
        recoveredCount.value = Object.keys(recoveredCoreDrafts).length;
        phase.value = "ready";
        options.drafts.value = mergedDrafts;
        return recoveredCount.value;
      } catch (error: unknown) {
        if (generation === loadGeneration && !disposing && !disposed) {
          phase.value = "failed";
          options.warning(loadWarning(error));
        }
        return recoveredCount.value;
      }
    })();

    loadPromise = operation;
    try {
      return await operation;
    } finally {
      if (loadPromise === operation) {
        loadPromise = null;
      }
    }
  }

  function collectIncrementalDelta(
    current: Readonly<Record<string, EditorDraftState>>
  ): { upsert: CatalogDraftRecovery; removedIds: string[] } {
    const dirty = dirtyDraftRecovery(current);
    const upsert: CatalogDraftRecovery = {};
    const removedIds: string[] = [];
    for (const [id, entry] of Object.entries(dirty)) {
      if (!sameRecoveryEntry(persistedDrafts.get(id), entry)) {
        upsert[id] = entry;
      }
    }
    for (const id of persistedDrafts.keys()) {
      if (!dirty[id]) removedIds.push(id);
    }
    return { upsert, removedIds };
  }

  async function drain(): Promise<void> {
    while (!disposed && phase.value === "ready") {
      const targetRevision = revision;
      if (targetRevision <= persistedRevision) return;
      const api = options.api();
      if (!api) return;
      const { upsert, removedIds } = collectIncrementalDelta(
        options.drafts.value
      );
      if (Object.keys(upsert).length === 0 && removedIds.length === 0) {
        persistedRevision = targetRevision;
        lastFailedRevision = -1;
        warningShown = false;
        notifyPendingFailure = false;
        continue;
      }

      try {
        await api.saveDraftRecovery(upsert, {
          incremental: true,
          ...(removedIds.length ? { removedIds } : {})
        });
        for (const [id, entry] of Object.entries(upsert)) {
          persistedDrafts.set(id, entry);
        }
        for (const id of removedIds) {
          persistedDrafts.delete(id);
        }
        persistedRevision = targetRevision;
        lastFailedRevision = -1;
        warningShown = false;
        notifyPendingFailure = false;
      } catch {
        lastFailedRevision = targetRevision;
        if (notifyPendingFailure && !warningShown) {
          warningShown = true;
          options.warning(
            t(
              "draftRecoveryPersistence.unsavedDraftsCouldNotBeWrittenToTheRecovery"
            )
          );
        }
        return;
      }
    }
  }

  function assertPersisted(): void {
    if (phase.value !== "ready" || persistedRevision < revision) {
      throw new Error(t("builtins.recoveryPending"));
    }
  }

  async function flush(
    flushOptions: { notify?: boolean; strict?: boolean } = {}
  ): Promise<void> {
    if (flushOptions.strict && loadPromise) await loadPromise;
    if (disposed || phase.value !== "ready") {
      if (
        flushOptions.strict &&
        Object.keys(dirtyDraftRecovery(options.drafts.value)).length
      ) {
        assertPersisted();
      }
      return;
    }
    cancelTimer();
    notifyPendingFailure ||= flushOptions.notify !== false;
    if (drainPromise) {
      await drainPromise;
      if (flushOptions.strict) assertPersisted();
      return;
    }

    const operation = drain();
    drainPromise = operation;
    try {
      await operation;
      if (flushOptions.strict) assertPersisted();
    } finally {
      if (drainPromise === operation) {
        drainPromise = null;
      }
      if (
        phase.value === "ready" &&
        !disposing &&
        !disposed &&
        lastFailedRevision >= 0 &&
        revision > lastFailedRevision
      ) {
        schedule();
      }
    }
  }

  function beforeUnload(event?: BeforeUnloadEvent): void {
    // A change after the acknowledged close flush must veto native unload.
    // Starting an asynchronous write during unload is not a durability guarantee.
    const delta = collectIncrementalDelta(options.drafts.value);
    if (Object.keys(delta.upsert).length || delta.removedIds.length) {
      event?.preventDefault();
      if (event) event.returnValue = "";
    }
    void flush({ notify: false });
  }

  async function dispose(): Promise<void> {
    if (disposePromise) return disposePromise;
    if (disposed) return;

    const operation = (async () => {
      disposing = true;
      loadGeneration += 1;
      stopWatchingDrafts();
      cancelTimer();
      if (phase.value === "ready") {
        await flush({ notify: false });
      }
      disposed = true;
      disposing = false;
      phase.value = "disposed";
    })();
    disposePromise = operation;
    await operation;
  }

  return {
    phase,
    recoveredCount,
    load,
    flush,
    beforeUnload,
    nextTimestamp: () => clock.next(),
    dispose
  };
}
