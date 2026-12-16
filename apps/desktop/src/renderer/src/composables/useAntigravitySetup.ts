import type {
  AntigravityApi,
  AntigravitySetupState,
  ExternalAgentSelection
} from "@deepwrite/contracts";
import { shallowRef, watch } from "vue";
import { deepwriteApi } from "../api/deepwrite";
import { uiMessage } from "../ui-feedback";
import {
  antigravityErrorText,
  antigravityRefreshFailure,
  antigravityT
} from "./antigravityLabels";

const setup = shallowRef<AntigravitySetupState>();
let cacheApi: AntigravityApi | undefined;
let subscribers = 0;
let unsubscribe: (() => void) | undefined;
let revision = 0;

function publish(state: AntigravitySetupState) {
  revision += 1;
  setup.value = state;
}

function syncCacheApi(): AntigravityApi | undefined {
  const api = deepwriteApi()?.antigravity;
  if (api !== cacheApi) {
    cacheApi = api;
    revision += 1;
    setup.value = undefined;
  }
  return api;
}

export function antigravitySelectionMissing(
  selection: ExternalAgentSelection
): boolean {
  syncCacheApi();
  const catalog = setup.value?.catalog;
  if (!catalog?.fetchedAt) return false;
  const model = catalog.models.find(({ id }) => id === selection.model);
  return (
    !model ||
    Boolean(
      selection.thoughtLevel &&
      !model.thoughtLevels.some(({ id }) => id === selection.thoughtLevel)
    )
  );
}

export function useAntigravitySetup(active = () => true) {
  const api = syncCacheApi();
  watch(
    active,
    (enabled, _, onCleanup) => {
      if (!enabled || !api) return;
      subscribers += 1;
      unsubscribe ??= api.onSetupChanged(publish);
      onCleanup(() => {
        if (--subscribers !== 0) return;
        unsubscribe?.();
        unsubscribe = undefined;
        revision += 1;
      });
    },
    { immediate: true }
  );

  async function request(command: () => Promise<AntigravitySetupState>) {
    const before = revision;
    const state = await command();
    // A slow reply must not replace a newer event or revive an unmounted subscription.
    if (before === revision && subscribers > 0) publish(state);
    return state;
  }

  async function loadCatalog(
    mode: Parameters<AntigravityApi["catalog"]>[0]["mode"]
  ) {
    if (!api) return;
    try {
      const { catalog } = await request(() => api.catalog({ mode }));
      if (mode === "refresh" && catalog.lastRefreshError) {
        uiMessage.error(
          antigravityRefreshFailure(
            antigravityT(catalog.lastRefreshError.reason),
            catalog.fetchedAt
          )
        );
      }
    } catch (cause) {
      if (mode === "refresh") uiMessage.error(antigravityErrorText(cause));
    }
  }

  return { api, setup, request, loadCatalog };
}
