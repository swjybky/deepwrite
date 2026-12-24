<script setup lang="ts">
import { computed, ref } from "vue";
import { deviceSyncT } from "./messages";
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
  loadInitialStatus,
  run,
  scope
} = useDeviceSync(props.refreshSync, props.prepareSync);

const tab = ref<"sync" | "records" | "settings">("sync");
const tabs = computed(() => [
  { id: "sync" as const, label: t("tabSync") },
  { id: "records" as const, label: t("tabRecords") },
  { id: "settings" as const, label: t("tabSettings") }
]);
/** The way being connected while another one is, or was, in use. */
const connecting = ref<"official" | "jianguoyun" | "webdav" | null>(null);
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
  void run({ operation: "check" });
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
    <section v-if="!status" class="sync-card" :aria-busy="initialLoading">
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
    <SyncConnectionForm
      v-else-if="!connected || connecting"
      :key="connecting ?? 'first'"
      :config="status.config"
      :initial="connecting"
      :others="connecting ? [] : status.otherSpaces"
      :pending="pending"
      :request="run"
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
        @request="run"
      />
      <SyncRecords
        v-else-if="tab === 'records'"
        :history="status.history"
        :pending="pending"
        @restore="(historyId) => run({ operation: 'restore', historyId })"
      />
      <SyncSettings
        v-else
        :status="status"
        :items="scope.items.value"
        :pending="pending"
        :request="run"
        @connect="(provider) => (connecting = provider)"
        @toggle="scope.toggle"
      />
    </template>
  </section>
</template>
