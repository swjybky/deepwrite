import type {
  OfficialAgentConfigState,
  OfficialAgentDeleteHostProjectResult,
  OfficialAgentHost,
  OfficialAgentHostProjectsResult,
  OfficialAgentListTransfersInput,
  OfficialAgentTransferList,
  OfficialAgentTransferResult
} from "@deepwrite/contracts/renderer";
import { computed, ref, shallowRef, watch } from "vue";
import { deepwriteApi } from "../api/deepwrite";
import { useSettingsStore } from "../stores/settingsStore";
import { officialAgentConnectionDiagnostic } from "./officialAgentPanelLabels";
import { uiMessage } from "../ui-feedback";
import { submitOfficialAgentTransfer } from "../utils/officialAgentTransfer";
import { formatCnyAmount, formatUsdAmount } from "../utils/officialAgentMoney";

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

function parseOptionalNumber(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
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
  const refreshing = ref(false);
  const selectingHostId = ref<string | null>(null);
  const transferring = ref(false);
  const testing = ref(false);
  const togglingModelId = ref<string | null>(null);
  const busy = computed(
    () =>
      refreshing.value ||
      selectingHostId.value !== null ||
      transferring.value ||
      testing.value ||
      togglingModelId.value !== null
  );
  const selectedHost = computed<OfficialAgentHost | null>(() => {
    const current = state.value;
    if (!current?.selectedHostId) return null;
    return (
      current.hosts.find((host) => host.id === current.selectedHostId) ?? null
    );
  });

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

  function syncSettingsStoreModelQuota(
    modelQuota: OfficialAgentTransferResult["modelQuota"],
    queriedAt = new Date().toISOString()
  ): void {
    try {
      const settingsStore = useSettingsStore();
      const current = settingsStore.siteOfficialQuota;
      const used = parseOptionalNumber(modelQuota.used) ?? current?.used ?? 0;
      const remaining = modelQuota.unlimited
        ? null
        : parseOptionalNumber(modelQuota.remaining);
      const total = modelQuota.unlimited
        ? null
        : parseOptionalNumber(modelQuota.total);
      settingsStore.siteOfficialQuota = {
        queriedAt,
        used,
        remaining,
        total,
        unlimited: modelQuota.unlimited,
        ...(current?.allowedTools
          ? { allowedTools: current.allowedTools }
          : {}),
        ...(current?.targetRevision
          ? { targetRevision: current.targetRevision }
          : {})
      };
    } catch {
      // Pinia store may not be mounted in isolated unit tests.
    }
  }

  watch(
    active,
    (enabled, _, onCleanup) => {
      if (!enabled || !api) return;
      subscribers += 1;
      const isFirstSubscriber = subscribers === 1;
      unsubscribe ??= api.onStateChanged(publish);
      if (isFirstSubscriber || !state.value) {
        void request(() => api.getState())
          .then((loaded) => {
            if (loaded.hasSiteApiKey && !loaded.overviewFetchedAt) {
              void request(() => api.getOverview()).catch(() => undefined);
            }
          })
          .catch(() => undefined);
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

  async function refresh(options?: {
    silent?: boolean;
  }): Promise<OfficialAgentConfigState | undefined> {
    if (!api || refreshing.value) return undefined;
    refreshing.value = true;
    try {
      const next = await request(() => api.getOverview());
      if (next.modelQuota) {
        syncSettingsStoreModelQuota(
          next.modelQuota,
          next.overviewFetchedAt ?? new Date().toISOString()
        );
      }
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

  async function selectHost(
    hostId: string
  ): Promise<OfficialAgentConfigState | undefined> {
    if (!api || busy.value) return undefined;
    selectingHostId.value = hostId;
    try {
      const next = await request(() => api.selectHost(hostId));
      const matched = next.hosts.find((host) => host.id === hostId);
      if (toastT) {
        uiMessage.success(
          msg("hostSelectedToast", { name: matched?.name ?? hostId })
        );
      }
      return next;
    } catch (cause) {
      if (toastT) {
        uiMessage.error(
          msg("hostSelectFailed", {
            reason: errorReason(cause, msg("unknownError"))
          })
        );
      }
      return undefined;
    } finally {
      selectingHostId.value = null;
    }
  }

  async function transferQuota(
    amountCny: string
  ): Promise<OfficialAgentTransferResult | undefined> {
    const tenantId = state.value?.tenantId;
    if (!api || !tenantId || transferring.value) return undefined;
    transferring.value = true;
    try {
      const result = await submitOfficialAgentTransfer(
        tenantId,
        amountCny,
        (input) => api.transferQuota(input)
      );
      if (state.value?.tenantId === tenantId)
        syncSettingsStoreModelQuota(result.modelQuota);
      if (toastT) {
        uiMessage.success(
          msg("transferSucceeded", {
            cny: formatCnyAmount(result.cnyDeducted),
            usd: formatUsdAmount(result.usdCredited)
          })
        );
      }
      return result;
    } catch (cause) {
      if (toastT) {
        uiMessage.error(
          msg("transferFailed", {
            reason: errorReason(cause, msg("unknownError"))
          })
        );
      }
      return undefined;
    } finally {
      transferring.value = false;
    }
  }

  async function listTransfers(
    input?: OfficialAgentListTransfersInput
  ): Promise<OfficialAgentTransferList | undefined> {
    if (!api) return undefined;
    return api.listTransfers(input);
  }

  async function listHostProjects(
    hostId: string
  ): Promise<OfficialAgentHostProjectsResult | undefined> {
    if (!api) return undefined;
    return api.listHostProjects(hostId);
  }

  async function deleteHostProject(
    hostId: string,
    workId: string
  ): Promise<OfficialAgentDeleteHostProjectResult | undefined> {
    if (!api) return undefined;
    return api.deleteHostProject(hostId, workId);
  }

  async function testConnection(
    hostId?: string
  ): Promise<OfficialAgentConfigState | undefined> {
    if (!api || busy.value) return undefined;
    testing.value = true;
    try {
      const next = await request(() => api.testConnection(hostId));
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
              reason:
                officialAgentConnectionDiagnostic(next) || msg("unknownError")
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
    selectedHost,
    busy,
    refreshing,
    selectingHostId,
    transferring,
    testing,
    togglingModelId,
    refresh,
    selectHost,
    transferQuota,
    listTransfers,
    listHostProjects,
    deleteHostProject,
    testConnection,
    setModelEnabled
  };
}
