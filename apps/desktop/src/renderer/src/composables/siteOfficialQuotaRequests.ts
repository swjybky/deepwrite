import { ref } from "vue";
import type { useSettingsStore } from "../stores/settingsStore";

// No key, recording or request content crosses between feature panels.
export const siteKeyRevision = ref(0);
export const siteToolActivity = ref(0);

type SettingsStore = ReturnType<typeof useSettingsStore>;
const generations = new WeakMap<SettingsStore, number>();

export function invalidateSiteOfficialQuota(store: SettingsStore): void {
  generations.set(store, (generations.get(store) ?? 0) + 1);
}

export function beginSiteOfficialQuotaRequest(store: SettingsStore) {
  invalidateSiteOfficialQuota(store);
  const generation = generations.get(store);
  const settings = store.modelSettings;
  return () =>
    generations.get(store) === generation && store.modelSettings === settings;
}
