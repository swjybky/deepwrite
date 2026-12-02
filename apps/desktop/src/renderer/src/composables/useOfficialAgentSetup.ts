import type {
  OfficialAgentConfigState,
  OfficialAgentSaveConfigInput
} from "@deepwrite/contracts/renderer";
import { computed, ref, shallowRef, watch } from "vue";
import { deepwriteApi } from "../api/deepwrite";
import { uiMessage } from "../ui-feedback";

const state = shallowRef<OfficialAgentConfigState>();
let subscribers = 0;
let unsubscribe: (() => void) | undefined;
let revision = 0;

function publish(next: OfficialAgentConfigState): void {
  revision += 1;
  state.value = next;
}

function errorReason(cause: unknown, fallback: string): string {
  if (cause instanceof Error && cause.message.trim()) {
    return cause.message.trim();
  }
  if (typeof cause === "string" && cause.trim()) {
    return cause.trim();
  }
  return fallback;
}

type ToastTranslator = (
  key: string,
  params?: Record<string, string | number>
) => string;

export function useOfficialAgentSetup(
  active = () => true,
  toastT?: ToastTranslator
) {
  const api = deepwriteApi()?.officialAgent;
  const saving = ref(false);
  const refreshing = ref(false);
  const testing = ref(false);
  const togglingModelId = ref<string | null>(null);
  const busy = computed(
    () =>
      saving.value ||
      refreshing.value ||
      testing.value ||
      togglingModelId.value !== null
  );
  const msg = (key: string, params?: Record<string, string | number>) =>
    toastT ? toastT(key, params) : key;

  async function request(
    command: () => Promise<OfficialAgentConfigState>
  ): Promise<OfficialAgentConfigState> {
    const before = revision;
    const next = await command();
    // A slow reply must not replace a newer event or revive an unmounted subscription.
    if (before === revision && subscribers > 0) publish(next);
    return next;
  }

  watch(
    active,
    (enabled, _, onCleanup) => {
      if (!enabled || !api) return;
      subscribers += 1;
      const isFirstSubscriber = subscribers === 1;
      unsubscribe ??= api.onStateChanged(publish);
      if (isFirstSubscriber || !state.value) {
        void request(() => api.getState()).catch(() => undefined);
      }
      onCleanup(() => {
        if (--subscribers !== 0) return;
        unsubscribe?.();
        unsubscribe = undefined;
        revision += 1;
        state.value = undefined;
      });
    },
    { immediate: true }
  );

  async function saveConfig(
    input: OfficialAgentSaveConfigInput
  ): Promise<OfficialAgentConfigState | undefined> {
    if (!api || busy.value) return undefined;
    saving.value = true;
    try {
      const next = await request(() => api.saveConfig(input));
      if (toastT) {
        if (next.connectionStatus === "error" && next.lastError) {
          uiMessage.warning(msg("saveFailed", { reason: next.lastError }));
        } else {
          uiMessage.success(msg("configSaved"));
        }
      }
      return next;
    } catch (cause) {
      if (toastT) {
        uiMessage.error(
          msg("saveFailed", { reason: errorReason(cause, msg("unknownError")) })
        );
      }
      return undefined;
    } finally {
      saving.value = false;
    }
  }

  async function clearApiKey(): Promise<OfficialAgentConfigState | undefined> {
    if (!api || busy.value) return undefined;
    saving.value = true;
    try {
      const next = await request(() => api.clearApiKey());
      if (toastT) uiMessage.success(msg("keyCleared"));
      return next;
    } catch (cause) {
      if (toastT) {
        uiMessage.error(
          msg("clearFailed", {
            reason: errorReason(cause, msg("unknownError"))
          })
        );
      }
      return undefined;
    } finally {
      saving.value = false;
    }
  }

  async function refresh(options?: {
    silent?: boolean;
  }): Promise<OfficialAgentConfigState | undefined> {
    if (!api || busy.value) return undefined;
    refreshing.value = true;
    try {
      const next = await request(() => api.refresh());
      if (!options?.silent && toastT) {
        if (next.connectionStatus === "error" && next.lastError) {
          uiMessage.error(msg("refreshFailed", { reason: next.lastError }));
        } else {
          uiMessage.success(msg("refreshed"));
        }
      }
      return next;
    } catch (cause) {
      if (!options?.silent && toastT) {
        uiMessage.error(
          msg("refreshFailed", {
            reason: errorReason(cause, msg("unknownError"))
          })
        );
      }
      return undefined;
    } finally {
      refreshing.value = false;
    }
  }

  async function testConnection(): Promise<
    OfficialAgentConfigState | undefined
  > {
    if (!api || busy.value) return undefined;
    testing.value = true;
    try {
      const next = await request(() => api.testConnection());
      if (toastT) {
        if (next.connectionStatus === "connected") {
          uiMessage.success(
            next.latencyMs !== undefined
              ? msg("testSucceeded", { ms: next.latencyMs })
              : msg("testSucceededNoRtt")
          );
        } else {
          uiMessage.error(
            msg("testFailed", {
              reason: next.lastError || msg("unknownError")
            })
          );
        }
      }
      return next;
    } catch (cause) {
      if (toastT) {
        uiMessage.error(
          msg("testFailed", { reason: errorReason(cause, msg("unknownError")) })
        );
      }
      return undefined;
    } finally {
      testing.value = false;
    }
  }

  async function setModelEnabled(
    modelId: string,
    enabled: boolean
  ): Promise<OfficialAgentConfigState | undefined> {
    if (!api || busy.value) return undefined;
    togglingModelId.value = modelId;
    try {
      const next = await request(() => api.setModelEnabled(modelId, enabled));
      if (toastT) {
        uiMessage.success(msg(enabled ? "modelEnabled" : "modelDisabled"));
      }
      return next;
    } catch (cause) {
      if (toastT) {
        uiMessage.error(
          msg("toggleModelFailed", {
            reason: errorReason(cause, msg("unknownError"))
          })
        );
      }
      return undefined;
    } finally {
      togglingModelId.value = null;
    }
  }

  return {
    api,
    state,
    busy,
    saving,
    refreshing,
    testing,
    togglingModelId,
    saveConfig,
    clearApiKey,
    refresh,
    testConnection,
    setModelEnabled
  };
}
