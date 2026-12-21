<script setup lang="ts">
import { deviceSyncT } from "./messages";
import { locale } from "../../i18n";
import { computed } from "vue";
import { Translation as I18nT } from "vue-i18n";
import type { SyncRequest, SyncStatus } from "@deepwrite/contracts/renderer";
import { syncPresentation } from "./presentation";
import SyncAdoptionButtons from "./SyncAdoptionButtons.vue";
import SyncProgressPanel from "./SyncProgressPanel.vue";
import { syncProgressPresentation } from "./progressPresentation";
import "./sync-status-card.css";

const t = deviceSyncT;
const props = defineProps<{ status: SyncStatus; pending: boolean }>();
const emit = defineEmits<{ request: [input: SyncRequest] }>();
const view = computed(() => syncPresentation(props.status));
const progress = computed(() =>
  syncProgressPresentation(props.status, props.pending)
);
const first = computed(() =>
  props.status.issues.some((issue) => issue.reason === "first-sync")
);
const isOfficial = computed(() => props.status.config?.provider === "official");
const autoSyncDesc = computed(() => {
  const auto = props.status.autoSync;
  if (!auto || !auto.enabled || auto.state === "disabled") {
    return t("officialAutoSyncDisabled");
  }
  if (auto.state === "paused_conflict") {
    return t("officialAutoSyncPausedConflict");
  }
  if (auto.state === "waiting_agent_idle") {
    return t("officialAutoSyncWaitingAgent");
  }
  if (auto.lastSkipReason === "failed" && auto.state === "scheduled") {
    return t("officialAutoSyncFailed");
  }
  if (auto.state === "waiting_peer_online") {
    return t("officialAutoSyncWaitingPeer");
  }
  return t("officialAutoSyncRunning");
});
function toggleAutoSync() {
  const cfg = props.status.config;
  if (!cfg || cfg.provider !== "official") return;
  emit("request", {
    operation: "configure",
    config: { ...cfg, autoSyncOnline: !cfg.autoSyncOnline }
  });
}
</script>
<template>
  <section class="sync-card sync-status-card">
    <div class="sync-status-heading">
      <h2>{{ t("syncStatus") }}</h2>
      <div class="sync-badge-group">
        <span
          v-if="isOfficial"
          class="sync-status-badge"
          :class="
            status.expiredPeers?.length
              ? 'is-warning'
              : status.channelMode === 'official-relay'
                ? 'is-relay'
                : 'is-staging'
          "
        >
          {{
            status.expiredPeers?.length
              ? t("officialExpiredLabel")
              : status.channelMode === "official-relay"
                ? t("officialRelayLabel")
                : t("officialStagingLabel")
          }}
        </span>
        <span class="sync-status-badge">{{ progress.badge }}</span>
      </div>
    </div>
    <div v-if="isOfficial" class="sync-official-strip">
      <span>
        {{
          status.channelMode === "official-relay"
            ? t("officialRelayDesc", {
                count: status.onlineDeviceIds?.length ?? 0
              })
            : t("officialStagingDesc")
        }}
      </span>
      <span v-if="status.quota">
        {{
          t("officialStagingQuota", {
            used: (status.quota.usedBytes / (1024 * 1024)).toFixed(1),
            limit: Math.round(status.quota.limitBytes / (1024 * 1024))
          })
        }}
      </span>
    </div>
    <div
      v-if="isOfficial && status.config?.provider === 'official'"
      class="sync-autosync-row"
    >
      <div>
        <strong>{{ t("officialAutoSyncTitle") }}</strong>
        <p>{{ autoSyncDesc }}</p>
      </div>
      <input
        type="checkbox"
        :checked="status.config.autoSyncOnline"
        :aria-label="t('officialAutoSyncTitle')"
        :disabled="pending"
        @change="toggleAutoSync"
      />
    </div>
    <div class="sync-status-summary">
      <I18nT
        keypath="extras.deviceSync.uploadSummary"
        scope="global"
        tag="span"
        :plural="view.uploads.length"
      >
        <template #count
          ><strong>{{ view.uploads.length }}</strong></template
        >
      </I18nT>
      <I18nT
        keypath="extras.deviceSync.downloadSummary"
        scope="global"
        tag="span"
        :plural="view.downloads.length"
      >
        <template #count
          ><strong>{{ view.downloads.length }}</strong></template
        >
      </I18nT>
      <I18nT
        v-if="view.both.length"
        keypath="extras.deviceSync.bothChangedSummary"
        scope="global"
        tag="span"
        :plural="view.both.length"
      >
        <template #count
          ><strong>{{ view.both.length }}</strong></template
        >
      </I18nT>
    </div>
    <div class="sync-actions">
      <button
        v-if="!status.firstSyncConfirmed"
        class="sync-button"
        :disabled="pending"
        @click="emit('request', { operation: 'sync', confirmFirst: first })"
      >
        {{ first ? t("confirmFirstSync") : t("previewFirstSync") }}
      </button>
      <template v-else>
        <button
          class="sync-button"
          :disabled="pending || !view.uploads.length"
          @click="emit('request', { operation: 'sync', direction: 'upload' })"
        >
          {{ t("uploadLocalChanges") }}
        </button>
        <button
          class="sync-button secondary"
          :disabled="pending || !view.downloads.length"
          @click="emit('request', { operation: 'sync', direction: 'download' })"
        >
          {{ t("downloadRemoteUpdates") }}
        </button>
        <SyncAdoptionButtons
          v-if="view.adoptionKeys.length"
          all
          :pending="pending"
          @resolve="
            (side) =>
              emit('request', {
                operation: 'sync',
                adoption: { side, keys: view.adoptionKeys }
              })
          "
        />
      </template>
      <button
        class="sync-button quiet"
        :disabled="pending"
        @click="emit('request', { operation: 'check' })"
      >
        {{ t("checkRemoteUpdates") }}
      </button>
    </div>
    <p v-if="view.adoptionKeys.length">
      {{ t("resolveIncompleteHelp") }}
    </p>
    <SyncProgressPanel
      :progress="progress"
      :pending="pending"
      @cancel="emit('request', { operation: 'cancel' })"
    />
    <details class="sync-status-records">
      <summary>{{ t("syncRecords") }}</summary>
      <p>
        {{
          status.lastSuccessAt
            ? t("lastSuccess", {
                date: new Date(status.lastSuccessAt).toLocaleString(locale)
              })
            : status.firstSyncConfirmed
              ? t("noFullSuccess")
              : t("firstSyncIncomplete")
        }}
      </p>
      <p v-if="status.firstSyncConfirmed">{{ view.receipt }}</p>
      <p v-if="status.lastTransferSummary">
        {{
          t("officialTransferSummary", {
            changed: status.lastTransferSummary.changedFiles,
            skipped: status.lastTransferSummary.skippedFiles,
            kb: Math.max(
              1,
              Math.round(status.lastTransferSummary.transferredBytes / 1024)
            )
          })
        }}
      </p>
      <p>
        {{
          t("uploadedChangesVisibility", {
            status: status.lastCheckedAt
              ? t("remoteCheckedAt", {
                  date: new Date(status.lastCheckedAt).toLocaleString(locale)
                })
              : t("remoteNotChecked")
          })
        }}
      </p>
    </details>
  </section>
</template>
