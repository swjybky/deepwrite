import { getActivePinia } from "pinia";
import { computed, onMounted, ref } from "vue";
import { deepwriteApi } from "../api/deepwrite";
import { useSettingsStore } from "../stores/settingsStore";

/**
 * Reactive experimental Antigravity toggle for settings panels.
 * Uses `settingsStore` when Pinia is active, and falls back to reading
 * `generalSettings.list()` on mount for isolated component tests without Pinia.
 */
export function useAntigravityEnabled() {
  const activePinia = getActivePinia();
  if (activePinia) {
    const settingsStore = useSettingsStore(activePinia);
    return computed(
      () => settingsStore.generalSettings.experimentalAntigravity === true
    );
  }
  const enabled = ref(false);
  onMounted(async () => {
    try {
      enabled.value =
        (await deepwriteApi()?.generalSettings.list())?.settings
          .experimentalAntigravity === true;
    } catch {
      enabled.value = false;
    }
  });
  return enabled;
}
