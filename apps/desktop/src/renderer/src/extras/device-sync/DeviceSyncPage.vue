<script setup lang="ts">
import { syncItemTitle } from "./presentation";
import { syncText } from "./displayText";
import { deviceSyncT } from "./messages";
import { createScopedTranslator, locale } from "../../i18n";
import { computed, ref, watch } from "vue";
import QRCode from "qrcode/lib/browser.js";
import type {
  OfficialSyncOverview,
  SyncHistory
} from "@deepwrite/contracts/renderer";
import AppIcon from "../../components/AppIcon.vue";
import { useDeviceSync } from "./useDeviceSync";
import SyncConnectionForm from "./SyncConnectionForm.vue";
import SyncConflictCard from "./SyncConflictCard.vue";
import SyncStatusCard from "./SyncStatusCard.vue";
import SyncChangesPanel from "./SyncChangesPanel.vue";
import SyncInitializationPanel from "./SyncInitializationPanel.vue";
import SyncContentPanel from "./SyncContentPanel.vue";
import { uiMessage } from "../../ui-feedback";
import "./device-sync.css";

const extrasT = createScopedTranslator("extras");
const t = deviceSyncT;
const props = defineProps<{
  prepareSync(): Promise<boolean>;
  refreshSync(): Promise<void>;
}>();
const {
  status,
  pending,
  initialLoading,
  initError,
  clearInitError,
  loadInitialStatus,
  run,
  scope
} = useDeviceSync(props.refreshSync, props.prepareSync);
const tab = ref("overview");
const qr = ref("");
const restoring = ref<Omit<SyncHistory, "item"> | null>(null);
const officialOverview = ref<OfficialSyncOverview | null>(null);
const unbinding = ref<{ id: string; name: string } | null>(null);
const isOfficial = computed(
  () => status.value?.config?.provider === "official"
);
async function loadOfficialOverview() {
  if (!isOfficial.value) return;
  const res = await run({ operation: "official-overview" });
  if (res?.kind === "official-overview") officialOverview.value = res.overview;
}
watch(tab, (next) => {
  if (next === "devices" && isOfficial.value) void loadOfficialOverview();
});
async function confirmUnbind() {
  const target = unbinding.value;
  if (!target) return;
  unbinding.value = null;
  const res = await run({
    operation: "official-revoke-device",
    deviceId: target.id
  });
  if (res?.kind === "official-overview") officialOverview.value = res.overview;
}
function isDeviceOnline(id: string): boolean {
  const ov = officialOverview.value?.devices.find((d) => d.deviceId === id);
  if (ov) return ov.online;
  return status.value?.onlineDeviceIds?.includes(id) ?? false;
}
const quotaPercent = computed(() => {
  const q = status.value?.quota;
  if (!q || q.limitBytes <= 0) return 0;
  return Math.min(100, Math.round((q.usedBytes / q.limitBytes) * 100));
});
/** A skipped item leaves the pending list at once; its saved issue goes with the next run. */
const openIssues = computed(() => {
  const skipped = new Set(
    scope.items.value.filter((item) => !item.included).map((item) => item.key)
  );
  return (status.value?.issues ?? []).filter(
    (issue) => issue.reason !== "first-sync" && !skipped.has(issue.key)
  );
});
const tabs = [
  {
    id: "overview",
    get label() {
      return t("pendingSync");
    }
  },
  {
    id: "content",
    get label() {
      return t("syncScope");
    }
  },
  {
    id: "devices",
    get label() {
      return t("devices");
    }
  },
  {
    id: "history",
    get label() {
      return t("historyRecovery");
    }
  },
  {
    id: "initialization",
    get label() {
      return t("initializeFromRemote");
    }
  },
  {
    id: "connection",
    get label() {
      return t("connectionSettings");
    }
  }
];
async function connectPhone() {
  const result = await run({ operation: "code" });
  if (result?.kind !== "code") return;
  try {
    qr.value = await QRCode.toDataURL(result.code, {
      width: 256,
      margin: 2,
      errorCorrectionLevel: "M"
    });
  } catch {
    uiMessage.error(t("connectionCodeFailed"));
  }
}
async function restore() {
  const entry = restoring.value;
  if (!entry) return;
  restoring.value = null;
  await run({ operation: "restore", historyId: entry.id });
}
</script>
<template>
  <section class="device-sync-page" :aria-label="t('deviceSync')">
    <header class="sync-page-heading">
      <div>
        <p class="sync-eyebrow">{{ t("syncEyebrow") }}</p>
        <h1>{{ t("deviceSync") }}</h1>
        <p>{{ t("syncDescription") }}</p>
      </div>
      <button
        v-if="status?.config?.spaceId && status.config.provider !== 'official'"
        class="sync-button secondary"
        :disabled="pending"
        @click="connectPhone"
      >
        {{ t("connectPhone") }}
      </button>
      <span
        v-else-if="status?.config?.provider === 'official'"
        class="sync-status-badge is-relay"
      >
        {{ t("officialSyncBadge") }}
      </span>
    </header>
    <button
      v-if="status?.config?.spaceId && tab === 'connection'"
      class="sync-button quiet sync-back-button"
      @click="tab = 'overview'"
    >
      <AppIcon name="arrow-left" />
      <span>{{ t("backToSync") }}</span>
    </button>
    <section
      v-if="!status"
      class="sync-card"
      :aria-busy="initialLoading"
      :aria-label="t('readSyncStatus')"
    >
      <p role="status">
        {{ initialLoading ? t("loadingSyncStatus") : t("statusNotLoaded") }}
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
      v-else-if="!status.config?.spaceId || tab === 'connection'"
      :config="status?.config ?? null"
      :pending="pending"
      :request="run"
      @done="tab = 'overview'"
    />
    <template v-else>
      <SyncStatusCard :status="status" :pending="pending" @request="run" />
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
      <template v-if="tab === 'overview'">
        <section
          v-if="
            status.config?.provider === 'official' &&
            status.expiredPeers?.length
          "
          class="sync-card"
        >
          <h2>{{ t("officialExpiredTitle") }}</h2>
          <p>
            {{
              t("officialExpiredDesc", {
                names: status.expiredPeers.map((p) => p.deviceName).join("、")
              })
            }}
          </p>
          <button
            class="sync-button secondary"
            :disabled="pending"
            @click="run({ operation: 'sync', forceFullSnapshot: true })"
          >
            {{ t("officialForceRepublish") }}
          </button>
        </section>
        <section
          v-if="status.issues.some((entry) => entry.reason === 'unsupported')"
          class="sync-card"
        >
          <h2>{{ t("localWorksUnavailable") }}</h2>
          <p>{{ t("initializeHelp") }}</p>
          <button
            class="sync-button secondary"
            :disabled="pending"
            @click="tab = 'initialization'"
          >
            {{ t("initializeFromRemote") }}
          </button>
        </section>
        <SyncChangesPanel
          :status="status"
          :pending="pending"
          @resolve="
            (key, side) =>
              run({ operation: 'sync', adoption: { side, keys: [key] } })
          "
        />
        <SyncConflictCard
          v-for="issue in openIssues"
          :key="issue.token || issue.key"
          :issue="issue"
          :pending="pending"
          @skip="scope.toggle([issue.key], false)"
          @resolve="
            (side) =>
              run({
                operation: 'sync',
                adoption: { side, keys: [issue.key] }
              })
          "
        />
      </template>
      <SyncInitializationPanel
        v-if="tab === 'initialization'"
        :status="status"
        :pending="pending"
        :request="run"
        :error="initError"
        :clear-error="clearInitError"
      />
      <SyncContentPanel
        v-if="tab === 'content'"
        :items="scope.items.value"
        @toggle="(key, included) => scope.toggle([key], included)"
        @toggle-many="scope.toggle"
      />
      <section v-if="tab === 'devices'" class="sync-card">
        <div class="sync-status-heading">
          <h2>{{ t("connectedDevices") }}</h2>
          <span v-if="isOfficial" class="sync-status-badge">
            {{
              t("officialDeviceCount", {
                count:
                  officialOverview?.devices.length ?? status.devices.length,
                max: officialOverview?.limits.maxDevices ?? 5
              })
            }}
          </span>
        </div>
        <p>
          {{
            t("deviceStatusAsOf", {
              date: status.lastCheckedAt
                ? new Date(status.lastCheckedAt).toLocaleString(locale)
                : t("notChecked")
            })
          }}
        </p>
        <div v-if="isOfficial && status.quota" class="sync-quota-box">
          <div class="sync-quota-heading">
            <strong>{{ t("officialQuotaTitle") }}</strong>
            <span>{{
              t("officialStagingQuota", {
                used: (status.quota.usedBytes / (1024 * 1024)).toFixed(1),
                limit: Math.round(status.quota.limitBytes / (1024 * 1024))
              })
            }}</span>
          </div>
          <div class="sync-progress-track">
            <div
              class="sync-progress-fill"
              :style="{ width: `${quotaPercent}%` }"
            />
          </div>
        </div>
        <div
          v-for="device in status.devices"
          :key="device.id"
          class="sync-list-row"
        >
          <div class="sync-device-meta">
            <strong>
              <span
                v-if="isOfficial"
                class="sync-presence-dot"
                :class="
                  device.id === status.deviceId || isDeviceOnline(device.id)
                    ? 'is-online'
                    : 'is-offline'
                "
              />
              {{ device.name
              }}{{ device.id === status.deviceId ? t("thisDevice") : "" }}
            </strong>
            <small>
              <template v-if="isOfficial">
                {{
                  device.id === status.deviceId || isDeviceOnline(device.id)
                    ? t("officialOnline")
                    : t("officialOffline")
                }}
                ·
              </template>
              {{
                device.receivedCurrent
                  ? t("latestRetrieved")
                  : t("retrievalUnconfirmed")
              }}
              · {{ new Date(device.updatedAt).toLocaleString(locale) }}
            </small>
          </div>
          <button
            v-if="isOfficial && device.id !== status.deviceId"
            class="sync-button quiet"
            :disabled="pending"
            @click="unbinding = { id: device.id, name: device.name }"
          >
            {{ t("officialUnbind") }}
          </button>
        </div>
      </section>
      <section v-if="tab === 'history'" class="sync-card">
        <div class="sync-status-heading">
          <h2>{{ t("historyRecovery") }}</h2>
          <button
            v-if="!isOfficial"
            class="sync-button secondary"
            :disabled="pending"
            @click="run({ operation: 'sync', forceFullSnapshot: true })"
          >
            {{ t("checkAndRepair") }}
          </button>
        </div>
        <p>{{ t("restoreDescription") }}</p>
        <div
          v-for="entry in status.history"
          :key="entry.id"
          class="sync-list-row"
        >
          <span
            >{{ syncItemTitle(entry)
            }}<small
              >{{
                entry.descriptionText
                  ? syncText(entry.descriptionText)
                  : entry.description
              }}
              · {{ new Date(entry.at).toLocaleString(locale) }}</small
            ></span
          ><button
            class="sync-button secondary"
            :disabled="pending || !entry.canRestore"
            @click="restoring = entry"
          >
            {{ t("restoreVersion") }}
          </button>
        </div>
      </section>
    </template>
    <section v-if="qr" class="sync-card sync-pairing">
      <div>
        <h2>{{ t("scanConnectionCode") }}</h2>
        <p>{{ t("scanInstructions") }}</p>
        <p>{{ t("codeContainsNoPassword") }}</p>
        <button class="sync-button quiet" @click="qr = ''">
          {{ t("hideConnectionCode") }}
        </button>
      </div>
      <img :src="qr" width="256" height="256" :alt="t('connectionQrCode')" />
    </section>
    <div
      v-if="unbinding"
      class="sync-modal-backdrop"
      @click.self="unbinding = null"
    >
      <section
        class="sync-card"
        role="dialog"
        aria-modal="true"
        :aria-label="t('officialUnbindTitle')"
      >
        <h2>{{ t("officialUnbindTitle") }}</h2>
        <p>
          {{ t("officialUnbindConfirm", { name: unbinding.name }) }}
        </p>
        <div class="sync-tabs">
          <button class="sync-button secondary" @click="unbinding = null">
            {{ extrasT("cloudBackup.cancel") }}
          </button>
          <button class="sync-button" @click="confirmUnbind">
            {{ t("officialUnbind") }}
          </button>
        </div>
      </section>
    </div>
    <div
      v-if="restoring"
      class="sync-modal-backdrop"
      @click.self="restoring = null"
    >
      <section
        class="sync-card"
        role="dialog"
        aria-modal="true"
        :aria-label="t('restoreLocally')"
      >
        <h2>{{ t("restoreLocally") }}</h2>
        <p>
          {{
            t("restoreConfirmation", {
              title: syncItemTitle(restoring)
            })
          }}
        </p>
        <div class="sync-tabs">
          <button class="sync-button secondary" @click="restoring = null">
            {{ extrasT("cloudBackup.cancel") }}</button
          ><button class="sync-button" @click="restore">
            {{ t("restore") }}
          </button>
        </div>
      </section>
    </div>
  </section>
</template>
