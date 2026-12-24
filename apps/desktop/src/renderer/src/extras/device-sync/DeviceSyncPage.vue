<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { SyncStatus } from "@deepwrite/contracts/renderer";
import { requireMarketplaceLogin } from "../../stores/marketplaceLoginPrompt";
import { uiConfirm } from "../../ui-confirm";
import { uiMessage } from "../../ui-feedback";
import { deviceSyncT } from "./messages";
import { syncProviderName } from "./presentation";
import { useDeviceSync } from "./useDeviceSync";
import SyncConnectionForm from "./SyncConnectionForm.vue";
import SyncOverview from "./SyncOverview.vue";
import SyncRecords from "./SyncRecords.vue";
import SyncSettings from "./SyncSettings.vue";
import "./device-sync.css";

const t = deviceSyncT;
const props = defineProps<{
  prepareSync(): Promise<boolean>;
  refreshSync(): Promise<void>;
}>();
const {
  status,
  pending,
  active,
  initialLoading,
  refreshPhase,
  loadInitialStatus,
  refreshInBackground,
  run,
  request,
  scope
} = useDeviceSync(props.refreshSync, props.prepareSync);

const showInitialLoading = ref(false);
let loadingDelayTimer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => !status.value && initialLoading.value,
  (waiting) => {
    if (loadingDelayTimer) {
      clearTimeout(loadingDelayTimer);
      loadingDelayTimer = undefined;
    }
    if (!waiting) {
      showInitialLoading.value = false;
      return;
    }
    loadingDelayTimer = setTimeout(() => {
      showInitialLoading.value = true;
      loadingDelayTimer = undefined;
    }, 150);
  },
  { immediate: true }
);
onBeforeUnmount(() => {
  if (loadingDelayTimer) clearTimeout(loadingDelayTimer);
});

const tab = ref<"sync" | "records" | "settings">("sync");
const tabs = computed(() => [
  { id: "sync" as const, label: t("tabSync") },
  { id: "records" as const, label: t("tabRecords") },
  { id: "settings" as const, label: t("tabSettings") }
]);
type Provider = "official" | "jianguoyun" | "webdav";
/** The WebDAV way being connected or edited while another one is, or was, in use. */
const connecting = ref<Exclude<Provider, "official"> | null>(null);
const connected = computed(() => Boolean(status.value?.config?.spaceId));
const onlinePeers = computed(() => {
  const current = status.value;
  if (!current || current.config?.provider !== "official") return "";
  const own = current.config.deviceId ?? current.deviceId;
  const online = (current.onlineDeviceIds ?? []).filter((id) => id !== own);
  if (!online.length) return "";
  const names = online.flatMap(
    (id) => current.devices.find((device) => device.id === id)?.name ?? []
  );
  return names.length
    ? t("peersOnline", { devices: names.join(t("listSeparator")) })
    : t("otherDeviceOnline");
});
function connectionReady() {
  connecting.value = null;
  tab.value = "sync";
  void refreshInBackground({ skipLocalScan: true });
}

/**
 * Takes in and sends out what is left before the connection changes. Runs here rather than in the settings,
 * which are gone as soon as the sync tab shows the progress.
 */
async function leaveCurrent(next: Provider): Promise<boolean> {
  if (
    !(await uiConfirm({
      message: t("switchConfirm", { name: syncProviderName(next) }),
      confirmLabel: t("syncAndSwitch")
    }))
  )
    return false;
  tab.value = "sync";
  if (!status.value?.firstSyncConfirmed) return true;
  const synced = await run({ operation: "run", command: { kind: "sync" } });
  if (synced?.kind === "status" && synced.status.progress.phase === "cancelled")
    return false;
  return (
    synced !== null ||
    uiConfirm({
      message: t("switchWithoutSync"),
      confirmLabel: t("switchAnyway")
    })
  );
}
async function switchTo(space: SyncStatus["otherSpaces"][number]) {
  if (!(await leaveCurrent(space.provider))) return;
  if (!(await run({ operation: "switch", id: space.id }))) return;
  uiMessage.success(t("switched"));
  connectionReady();
}
async function connect(next: Provider) {
  if (!(await leaveCurrent(next))) return;
  if (next === "official") await connectOfficial();
  else connecting.value = next;
}
async function connectOfficial() {
  const result = await run({ operation: "official-overview" });
  if (result?.kind !== "official-overview") return;
  requireMarketplaceLogin(
    result.overview.signedIn,
    () => void enableOfficial()
  );
}
async function enableOfficial() {
  const switching = connected.value;
  const result = await run({
    operation: "official-enable",
    deviceName: status.value?.config?.deviceName ?? t("myComputer")
  });
  if (!result) return;
  if (switching) uiMessage.success(t("switched"));
  connectionReady();
}
</script>

<template>
  <section class="device-sync-page" :aria-label="t('deviceSync')">
    <header class="sync-page-heading">
      <h1>{{ t("deviceSync") }}</h1>
      <span v-if="onlinePeers" class="sync-peer">
        <i class="sync-dot is-online" aria-hidden="true" />{{ onlinePeers }}
      </span>
    </header>
    <section
      v-if="!status && (!initialLoading || showInitialLoading)"
      class="sync-card"
      :aria-busy="initialLoading"
    >
      <p role="status">
        {{ initialLoading ? t("loadingStatus") : t("readStatusFailed") }}
      </p>
      <button
        v-if="!initialLoading"
        class="sync-button secondary"
        @click="loadInitialStatus"
      >
        {{ t("reload") }}
      </button>
    </section>
    <template v-else-if="status">
      <SyncConnectionForm
        v-if="!connected || connecting"
        :key="connecting ?? 'first'"
        :config="status.config"
        :initial="connecting"
        :others="connecting ? [] : status.otherSpaces"
        :pending="pending"
        :request="run"
        @official="connectOfficial"
        @done="connectionReady"
        @cancel="connecting = null"
      />
      <template v-else>
        <nav class="sync-tabs" :aria-label="t('syncPages')">
          <button
            v-for="entry in tabs"
            :key="entry.id"
            :aria-current="tab === entry.id ? 'page' : undefined"
            @click="tab = entry.id"
          >
            {{ entry.label }}
          </button>
        </nav>
        <SyncOverview
          v-if="tab === 'sync'"
          :status="status"
          :items="scope.items.value"
          :active="active"
          :pending="pending"
          :refresh-phase="refreshPhase"
          @request="run"
        />
        <SyncRecords
          v-else-if="tab === 'records'"
          :history="status.history"
          :pending="pending"
          :refreshing="refreshPhase === 'local'"
          @restore="(historyId) => run({ operation: 'restore', historyId })"
        />
        <SyncSettings
          v-else
          :status="status"
          :items="scope.items.value"
          :pending="pending"
          :refreshing="refreshPhase === 'local'"
          :request="run"
          :read-request="request"
          @edit="(provider) => (connecting = provider)"
          @connect="connect"
          @switch="switchTo"
          @toggle="scope.toggle"
        />
      </template>
    </template>
  </section>
</template>
