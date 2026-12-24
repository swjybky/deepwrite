<script lang="ts">
import type { OfficialSyncOverview } from "@deepwrite/contracts/renderer";

const officialOverviewCache: { value: OfficialSyncOverview | null } = {
  value: null
};
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type {
  SyncRequest,
  SyncResponse,
  SyncStatus
} from "@deepwrite/contracts/renderer";
import AgentTeamSwitch from "../../components/AgentTeamSwitch.vue";
import AppIcon from "../../components/AppIcon.vue";
import { uiConfirm } from "../../ui-confirm";
import { uiMessage } from "../../ui-feedback";
import { deviceSyncT } from "./messages";
import { syncProviderName, syncTime } from "./presentation";
import SyncArrow from "./SyncArrow.vue";
import SyncContentPanel from "./SyncContentPanel.vue";

type Provider = "official" | "jianguoyun" | "webdav";
const PROVIDERS: Provider[] = ["official", "jianguoyun", "webdav"];

const t = deviceSyncT;
const props = defineProps<{
  status: SyncStatus;
  items: SyncStatus["items"];
  pending: boolean;
  refreshing?: boolean;
  request(input: SyncRequest): Promise<SyncResponse | null>;
  readRequest(input: SyncRequest): Promise<SyncResponse>;
}>();
const emit = defineEmits<{
  connect: [provider: Provider];
  refresh: [];
  toggle: [keys: string[], included: boolean];
}>();

const provider = computed(() => props.status.config?.provider ?? null);
const isOfficial = computed(() => provider.value === "official");
const currentDetail = computed(() => {
  const { config, quota } = props.status;
  if (!config) return "";
  if (config.provider !== "official") return config.directory;
  return quota
    ? t("officialUsage", {
        used: (quota.usedBytes / 1_048_576).toFixed(1),
        limit: Math.round(quota.limitBytes / 1_048_576)
      })
    : t("free");
});
const unused = computed(() =>
  PROVIDERS.filter(
    (value) =>
      value !== provider.value &&
      !props.status.otherSpaces.some((space) => space.provider === value)
  )
);

/** Takes in and sends out what is left before the connection changes. */
async function leaveCurrent(next: Provider): Promise<boolean> {
  if (
    !(await uiConfirm({
      message: t("switchConfirm", { name: syncProviderName(next) }),
      confirmLabel: t("syncAndSwitch")
    }))
  )
    return false;
  if (!props.status.firstSyncConfirmed) return true;
  const synced = await props.request({
    operation: "run",
    command: { kind: "sync" }
  });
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
  const result = await props.request({ operation: "switch", id: space.id });
  if (!result) return;
  uiMessage.success(t("switched"));
  emit("refresh");
}
async function connect(next: Provider) {
  if (await leaveCurrent(next)) emit("connect", next);
}

const autoSync = computed(() => props.status.autoSync);
const autoSyncNote = computed(() => {
  const state = autoSync.value;
  if (!state?.enabled) return "";
  if (!props.status.firstSyncConfirmed) return t("autoAfterFirst");
  if (state.state === "waiting_agent_idle") return t("autoWaitingAgent");
  if (state.lastSkipReason === "failed") return t("autoFailed");
  return "";
});

const overview = ref<OfficialSyncOverview | null>(
  isOfficial.value &&
    officialOverviewCache.value?.spaceId === props.status.config?.spaceId
    ? officialOverviewCache.value
    : null
);
const overviewRefreshing = ref(false);
let overviewEpoch = 0;
let unmounted = false;
async function loadOfficialOverview() {
  if (!isOfficial.value) {
    overview.value = null;
    overviewRefreshing.value = false;
    return;
  }
  const current = ++overviewEpoch;
  overviewRefreshing.value = true;
  try {
    const result = await props.readRequest({ operation: "official-overview" });
    if (unmounted || current !== overviewEpoch) return;
    if (result.kind === "official-overview") {
      officialOverviewCache.value = result.overview;
      overview.value = result.overview;
    }
  } catch {
    /* Keep the cached or last-synced device list when background overview refresh fails. */
  } finally {
    if (!unmounted && current === overviewEpoch)
      overviewRefreshing.value = false;
  }
}
watch(
  () => [isOfficial.value, props.status.config?.spaceId ?? ""] as const,
  ([official, spaceId]) => {
    overview.value =
      official && officialOverviewCache.value?.spaceId === spaceId
        ? officialOverviewCache.value
        : null;
    void loadOfficialOverview();
  },
  { flush: "post" }
);
onMounted(() => {
  void loadOfficialOverview();
});
onBeforeUnmount(() => {
  unmounted = true;
});
const devices = computed(() => {
  const { config, deviceId } = props.status;
  const ownId =
    config?.provider === "official" ? (config.deviceId ?? deviceId) : deviceId;
  const online = new Set(props.status.onlineDeviceIds ?? []);
  const published = new Map(
    props.status.devices.map((device) => [device.id, device])
  );
  const others = overview.value
    ? overview.value.devices
        .filter((device) => !device.thisDevice)
        .map((device) => ({
          id: device.deviceId,
          name: device.deviceName,
          online: device.online || online.has(device.deviceId),
          at: published.get(device.deviceId)?.updatedAt ?? null
        }))
    : [...published.values()]
        .filter((device) => device.id !== ownId)
        .map((device) => ({
          id: device.id,
          name: device.name,
          online: online.has(device.id),
          at: device.updatedAt
        }));
  return others;
});

const name = ref(props.status.config?.deviceName ?? "");
watch(
  () => props.status.config?.deviceName,
  (next) => (name.value = next ?? "")
);
async function rename() {
  const { config } = props.status;
  const next = name.value.trim();
  if (!config || !next || next === config.deviceName) {
    name.value = config?.deviceName ?? "";
    return;
  }
  const result = await props.request(
    config.provider === "official"
      ? {
          operation: "official-enable",
          deviceName: next,
          autoSyncOnline: config.autoSyncOnline
        }
      : { operation: "configure", config: { ...config, deviceName: next } }
  );
  if (!result) name.value = config.deviceName;
}
async function removeDevice(device: { id: string; name: string }) {
  if (
    !(await uiConfirm({
      message: t("removeDeviceConfirm", { name: device.name }),
      confirmLabel: t("remove"),
      danger: true
    }))
  )
    return;
  const result = await props.request({
    operation: "official-revoke-device",
    deviceId: device.id
  });
  if (result?.kind === "official-overview") {
    officialOverviewCache.value = result.overview;
    overview.value = result.overview;
  }
}

const code = ref("");
async function showCode() {
  if (code.value) {
    code.value = "";
    return;
  }
  const result = await props.request({ operation: "code" });
  if (result?.kind !== "code") return;
  try {
    const { default: QRCode } = await import("qrcode/lib/browser.js");
    code.value = await QRCode.toDataURL(result.code, {
      width: 256,
      margin: 2,
      errorCorrectionLevel: "M"
    });
  } catch {
    uiMessage.error(t("connectionCodeFailed"));
  }
}

async function overwrite(side: "cloud" | "local") {
  if (
    await uiConfirm({
      message:
        side === "cloud"
          ? t("overwriteCloudConfirm")
          : t("overwriteLocalConfirm"),
      confirmLabel:
        side === "cloud" ? t("overwriteCloud") : t("overwriteLocal"),
      danger: true
    })
  )
    void props.request({
      operation: "run",
      command: { kind: "overwrite", side }
    });
}
</script>

<template>
  <section class="sync-card">
    <h3>{{ t("providerTitle") }}</h3>
    <div v-if="provider" class="sync-row">
      <div class="sync-row-text">
        <strong>{{ syncProviderName(provider) }}</strong>
        <small>{{ currentDetail }}</small>
      </div>
      <button
        v-if="!isOfficial"
        class="sync-button quiet small"
        :disabled="pending"
        @click="emit('connect', provider)"
      >
        {{ t("editConnection") }}
      </button>
      <span class="sync-state">{{ t("inUse") }}</span>
    </div>
    <div v-for="space in status.otherSpaces" :key="space.id" class="sync-row">
      <div class="sync-row-text">
        <strong>{{ syncProviderName(space.provider) }}</strong>
        <small>{{
          [
            space.directory,
            space.lastSuccessAt &&
              t("lastSyncAt", { time: syncTime(space.lastSuccessAt) })
          ]
            .filter(Boolean)
            .join(" · ")
        }}</small>
      </div>
      <button
        class="sync-button secondary small"
        :disabled="pending"
        @click="switchTo(space)"
      >
        {{ t("switchTo") }}
      </button>
    </div>
    <div v-for="value in unused" :key="value" class="sync-row">
      <div class="sync-row-text">
        <strong>{{ syncProviderName(value) }}</strong>
        <small v-if="value === 'official'">{{ t("free") }}</small>
      </div>
      <button
        class="sync-button secondary small"
        :disabled="pending"
        @click="connect(value)"
      >
        {{ t("connect") }}
      </button>
    </div>
    <div class="sync-row">
      <div class="sync-row-text">
        <strong>{{ t("autoSync") }}</strong>
        <small v-if="autoSyncNote">{{ autoSyncNote }}</small>
      </div>
      <AgentTeamSwitch
        :model-value="autoSync?.enabled ?? false"
        :label="t('autoSync')"
        :disabled="pending"
        @update:model-value="
          (enabled) => request({ operation: 'auto', enabled })
        "
      />
    </div>
  </section>

  <section class="sync-card">
    <div class="sync-card-heading">
      <h3>{{ t("devicesTitle") }}</h3>
      <span
        v-if="overviewRefreshing"
        class="sync-refreshing"
        role="status"
        aria-live="polite"
      >
        <AppIcon name="refresh" :size="13" class="sync-spin" />
        {{ t("refreshingList") }}
      </span>
    </div>
    <div class="sync-row">
      <span class="sync-dot is-online" aria-hidden="true" />
      <div class="sync-row-text">
        <input
          v-model="name"
          class="sync-device-name"
          maxlength="80"
          :aria-label="t('deviceName')"
          :disabled="pending"
          @change="rename"
        />
      </div>
      <span class="sync-state">{{ t("thisDeviceName") }}</span>
    </div>
    <div v-for="device in devices" :key="device.id" class="sync-row">
      <span
        class="sync-dot"
        :class="{ 'is-online': device.online }"
        aria-hidden="true"
      />
      <div class="sync-row-text">
        <strong>{{ device.name }}</strong>
        <small>{{
          [
            device.online && t("online"),
            device.at && t("pushedAt", { time: syncTime(device.at) })
          ]
            .filter(Boolean)
            .join(" · ") || t("neverPushed")
        }}</small>
      </div>
      <button
        v-if="isOfficial"
        class="sync-button quiet small"
        :disabled="pending"
        @click="removeDevice(device)"
      >
        {{ t("remove") }}
      </button>
    </div>
    <div v-if="!isOfficial" class="sync-row">
      <div class="sync-row-text">
        <strong>{{ t("connectPhone") }}</strong>
        <small v-if="code">{{ t("connectPhoneHint") }}</small>
      </div>
      <button
        class="sync-button secondary small"
        :disabled="pending"
        :aria-expanded="Boolean(code)"
        @click="showCode"
      >
        {{ code ? t("hideCode") : t("showCode") }}
      </button>
    </div>
    <img
      v-if="code"
      class="sync-code"
      :src="code"
      width="256"
      height="256"
      :alt="t('connectionQrCode')"
    />
  </section>

  <SyncContentPanel
    :items="items"
    :refreshing="refreshing"
    @toggle="(keys, included) => emit('toggle', keys, included)"
  />

  <section class="sync-card">
    <h3>{{ t("mismatchTitle") }}</h3>
    <div class="sync-row">
      <AppIcon name="refresh" :size="16" />
      <div class="sync-row-text">
        <strong>{{ t("verifyCloud") }}</strong>
        <small>{{ t("verifyCloudHint") }}</small>
      </div>
      <button
        class="sync-button secondary small"
        :disabled="pending"
        @click="
          request({
            operation: 'run',
            command: { kind: 'sync', verify: true }
          })
        "
      >
        {{ t("verify") }}
      </button>
    </div>
    <div class="sync-row">
      <SyncArrow direction="up" />
      <div class="sync-row-text">
        <strong>{{ t("localWins") }}</strong>
      </div>
      <button
        class="sync-button secondary small"
        :disabled="pending"
        @click="overwrite('cloud')"
      >
        {{ t("overwriteCloud") }}
      </button>
    </div>
    <div class="sync-row">
      <SyncArrow direction="down" />
      <div class="sync-row-text">
        <strong>{{ t("cloudWins") }}</strong>
      </div>
      <button
        class="sync-button secondary small"
        :disabled="pending"
        @click="overwrite('local')"
      >
        {{ t("overwriteLocal") }}
      </button>
    </div>
  </section>
</template>
