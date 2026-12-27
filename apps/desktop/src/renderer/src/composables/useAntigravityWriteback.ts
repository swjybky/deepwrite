import { isLocalSdk } from "./localAgentProviders";
import { onScopeDispose, ref, shallowRef, watch } from "vue";
import type {
  AntigravityMappingChange,
  AntigravityWritebackEntry,
  AntigravityWritebackResult
} from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../api/deepwrite";
import { systemEventCenter } from "../events/systemEventCenter";
import { t } from "../i18n";
import { uiMessage } from "../ui-feedback";

type WritebackSource = "antigravity" | "official-agent";

export function useAntigravityWriteback(
  workId: () => string | undefined,
  sessionId: () => string,
  savesAutomatically: () => boolean = () => false
) {
  const changes = shallowRef<AntigravityMappingChange[]>([]);
  const pending = ref(false);
  const sourcesByPath = new Map<string, WritebackSource>();
  let generation = 0;

  async function refresh(notify = false) {
    const work = workId();
    const antigravityApi = deepwriteApi()?.antigravity;
    const officialAgentApi = deepwriteApi()?.officialAgent;
    const request = ++generation;
    if (!work || (!antigravityApi && !officialAgentApi)) return;

    let totalCalls = 0;
    let failedCalls = 0;
    const [localResult, cloudResult] = await Promise.all([
      antigravityApi
        ? ((totalCalls += 1),
          antigravityApi.mappingChanges(work).catch(() => {
            failedCalls += 1;
            return [] as AntigravityMappingChange[];
          }))
        : Promise.resolve([] as AntigravityMappingChange[]),
      officialAgentApi
        ? ((totalCalls += 1),
          officialAgentApi.mappingChanges(work).catch(() => {
            failedCalls += 1;
            return [] as AntigravityMappingChange[];
          }))
        : Promise.resolve([] as AntigravityMappingChange[])
    ]);

    if (generation !== request || workId() !== work) return;
    if (notify && totalCalls > 0 && failedCalls === totalCalls) {
      uiMessage.error(t("extras.bookIdentity.failed"));
      return;
    }

    const nextSources = new Map<string, WritebackSource>();
    const merged: AntigravityMappingChange[] = [];
    for (const item of localResult) {
      nextSources.set(item.path, "antigravity");
      merged.push(item);
    }
    for (const item of cloudResult) {
      if (nextSources.has(item.path)) {
        const existingIndex = merged.findIndex(
          (entry) => entry.path === item.path
        );
        if (existingIndex >= 0) merged.splice(existingIndex, 1);
      }
      nextSources.set(item.path, "official-agent");
      merged.push(item);
    }

    sourcesByPath.clear();
    for (const [entryPath, source] of nextSources) {
      sourcesByPath.set(entryPath, source);
    }
    changes.value = merged;
  }

  /**
   * Saves what a finished run changed. Copies found when a book opens may date
   * from a manual review, so those keep waiting for the user.
   */
  async function refreshAfterRun(notify: boolean) {
    await refresh(notify);
    if (savesAutomatically()) await settle("apply");
  }

  watch(
    workId,
    () => {
      changes.value = [];
      sourcesByPath.clear();
      pending.value = false;
      void refresh();
    },
    { immediate: true }
  );

  const unsubscribe = systemEventCenter.subscribeAll((event) => {
    if (
      (event.type === "agent.message_completed" ||
        event.type === "agent.error") &&
      (isLocalSdk(event.payload.runtime?.provider) ||
        event.payload.runtime?.provider === "antigravity" ||
        event.payload.runtime?.provider === "official-agent") &&
      event.payload.sessionId === sessionId()
    ) {
      void refreshAfterRun(true);
      return;
    }
    if (
      event.type === "officialAgent.dirtyFilesUpdated" &&
      event.payload.workId === workId()
    ) {
      void refreshAfterRun(false);
    }
  });
  onScopeDispose(() => {
    generation += 1;
    unsubscribe();
  });

  async function settle(
    action: AntigravityWritebackEntry["action"],
    path?: string
  ) {
    const work = workId();
    const antigravityApi = deepwriteApi()?.antigravity;
    const officialAgentApi = deepwriteApi()?.officialAgent;
    if (!work || (!antigravityApi && !officialAgentApi) || pending.value)
      return;

    const entries = changes.value
      .filter(
        (change) =>
          (!path || change.path === path) &&
          (action === "discard" ||
            (!change.readOnly &&
              (action === "overwrite" ? !change.removed : !change.conflict)))
      )
      .map(({ path: entryPath }) => ({ path: entryPath, action }));
    if (!entries.length) return;

    const localEntries: AntigravityWritebackEntry[] = [];
    const cloudEntries: AntigravityWritebackEntry[] = [];
    for (const entry of entries) {
      if (sourcesByPath.get(entry.path) === "official-agent") {
        cloudEntries.push(entry);
      } else {
        localEntries.push(entry);
      }
    }

    pending.value = true;
    const request = ++generation;
    try {
      const batches: Array<Promise<AntigravityWritebackResult>> = [];
      if (localEntries.length && antigravityApi) {
        batches.push(antigravityApi.applyMappingWriteback(work, localEntries));
      }
      if (cloudEntries.length && officialAgentApi) {
        batches.push(
          officialAgentApi.applyMappingWriteback(work, cloudEntries)
        );
      }
      if (!batches.length) return;

      const results = (await Promise.all(batches)).flat();
      if (workId() !== work || request !== generation) return;

      const blocked = new Map(
        results.map((result) => [result.path, result.status])
      );
      const saved = new Set(
        changes.value
          .filter(({ path }) => blocked.get(path) === "applied")
          .map(({ libraryId, entryId }) => `${libraryId}/${entryId}`)
      );
      changes.value = changes.value.flatMap((change) => {
        const status = blocked.get(change.path);
        if (
          status === "applied" ||
          status === "discarded" ||
          status === "unchanged"
        ) {
          sourcesByPath.delete(change.path);
          return [];
        }
        // Another agent's copy of an entry that was just saved is now behind it.
        if (
          status === "conflict" ||
          saved.has(`${change.libraryId}/${change.entryId}`)
        )
          return [{ ...change, conflict: true }];
        if (status === "read_only") return [{ ...change, readOnly: true }];
        return [change];
      });
    } catch {
      if (workId() === work && request === generation) {
        uiMessage.error(t("extras.bookIdentity.failed"));
        void refresh();
      }
    } finally {
      if (workId() === work) pending.value = false;
    }
  }

  return { changes, pending, settle };
}
