import { onScopeDispose, ref, shallowRef, watch } from "vue";
import type {
  AntigravityMappingChange,
  AntigravityWritebackEntry
} from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../api/deepwrite";
import { systemEventCenter } from "../events/systemEventCenter";
import { t } from "../i18n";
import { uiMessage } from "../ui-feedback";

export function useAntigravityWriteback(
  workId: () => string | undefined,
  sessionId: () => string
) {
  const changes = shallowRef<AntigravityMappingChange[]>([]);
  const pending = ref(false);
  let generation = 0;

  async function refresh(notify = false) {
    const work = workId();
    const api = deepwriteApi()?.antigravity;
    const request = ++generation;
    if (!work || !api) return;
    try {
      const result = await api.mappingChanges(work);
      if (generation === request && workId() === work) changes.value = result;
    } catch {
      if (notify && generation === request && workId() === work)
        uiMessage.error(t("extras.bookIdentity.failed"));
    }
  }

  watch(
    workId,
    () => {
      changes.value = [];
      pending.value = false;
      void refresh();
    },
    { immediate: true }
  );

  const unsubscribe = systemEventCenter.subscribeAll((event) => {
    if (
      (event.type === "agent.message_completed" ||
        event.type === "agent.error") &&
      event.payload.runtime?.provider === "antigravity" &&
      event.payload.sessionId === sessionId()
    ) {
      void refresh(true);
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
    const api = deepwriteApi()?.antigravity;
    if (!work || !api || pending.value) return;
    const entries = changes.value
      .filter(
        (change) =>
          (!path || change.path === path) &&
          (action === "discard" || (!change.conflict && !change.readOnly))
      )
      .map(({ path }) => ({ path, action }));
    if (!entries.length) return;
    pending.value = true;
    const request = ++generation;
    try {
      const results = await api.applyMappingWriteback(work, entries);
      if (workId() !== work || request !== generation) return;
      const blocked = new Map(
        results.map((result) => [result.path, result.status])
      );
      changes.value = changes.value.flatMap((change) => {
        const status = blocked.get(change.path);
        if (
          status === "applied" ||
          status === "discarded" ||
          status === "unchanged"
        )
          return [];
        if (status === "conflict") return [{ ...change, conflict: true }];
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
