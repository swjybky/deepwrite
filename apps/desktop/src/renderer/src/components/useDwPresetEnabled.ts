import { onMounted, ref } from "vue";
import { deepwriteApi } from "../api/deepwrite";

/** Read once on mount: the panel is remounted after the setting is changed elsewhere. */
export function useDwPresetEnabled() {
  const enabled = ref(false);
  onMounted(async () => {
    try {
      enabled.value =
        (await deepwriteApi()?.generalSettings.list())?.settings
          .experimentalDwPreset === true;
    } catch {
      enabled.value = false;
    }
  });
  return enabled;
}
