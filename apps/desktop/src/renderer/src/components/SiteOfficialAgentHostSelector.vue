<script setup lang="ts">
import type {
  OfficialAgentHost,
  OfficialAgentSelectedHostUnavailableReason
} from "@deepwrite/contracts/renderer";
import { computed } from "vue";
import { officialAgentPanelT as t } from "../composables/officialAgentPanelLabels";

const props = defineProps<{
  hosts: readonly OfficialAgentHost[];
  selectedHostId: string | null;
  selectedHostUnavailableReason?:
    OfficialAgentSelectedHostUnavailableReason | undefined;
  selectingHostId: string | null;
  testing: boolean;
  latencyMs?: number | undefined;
  busy: boolean;
}>();

const emit = defineEmits<{
  selectHost: [hostId: string];
  testConnection: [hostId: string];
  manageProjects: [host: OfficialAgentHost];
}>();

const selectedHost = computed(() =>
  props.selectedHostId
    ? (props.hosts.find((host) => host.id === props.selectedHostId) ?? null)
    : null
);

function hostStatusText(host: OfficialAgentHost): string {
  if (host.maintenanceMode) return t("hostStatusMaintenance");
  switch (host.healthStatus) {
    case "online":
      return t("hostStatusOnline");
    case "degraded":
      return t("hostStatusDegraded");
    case "offline":
      return t("hostStatusOffline");
    default:
      return t("hostStatusUnknown");
  }
}

function hostTone(host: OfficialAgentHost): "online" | "busy" | "offline" {
  if (
    host.maintenanceMode ||
    !host.selectable ||
    host.healthStatus === "offline"
  ) {
    return "offline";
  }
  if (host.healthStatus === "degraded" || host.queuedRuns > 0) {
    return "busy";
  }
  return "online";
}
</script>

<template>
  <section class="agent-hosts-card" aria-labelledby="agent-hosts-title">
    <header class="agent-hosts-header">
      <div>
        <span class="agent-hosts-kicker">{{ t("hostsKicker") }}</span>
        <h3 id="agent-hosts-title">{{ t("hostsTitle") }}</h3>
        <p>{{ t("hostsDescription") }}</p>
      </div>
    </header>

    <div
      v-if="selectedHostUnavailableReason === 'missing'"
      class="agent-host-warning"
      role="alert"
    >
      {{ t("hostMissingBanner") }}
    </div>
    <div
      v-else-if="selectedHostUnavailableReason && selectedHost"
      class="agent-host-warning"
      role="alert"
    >
      {{
        t("hostUnavailableBanner", {
          name: selectedHost.name,
          status:
            selectedHostUnavailableReason === "maintenance"
              ? t("hostStatusMaintenance")
              : t("hostStatusOffline")
        })
      }}
    </div>

    <p v-if="hosts.length === 0" class="agent-hosts-empty">
      {{ t("hostsEmpty") }}
    </p>

    <div v-else class="agent-hosts-grid">
      <article
        v-for="host in hosts"
        :key="host.id"
        class="agent-host-item"
        :class="{
          'is-selected': host.id === selectedHostId,
          'is-unavailable': !host.selectable
        }"
      >
        <div class="agent-host-top">
          <div class="agent-host-identity">
            <span
              class="agent-host-dot"
              :class="`is-${hostTone(host)}`"
              aria-hidden="true"
            />
            <strong>{{ host.name }}</strong>
            <span v-if="host.region" class="agent-host-region">{{
              host.region
            }}</span>
            <span
              class="agent-host-status-pill"
              :class="`is-${hostTone(host)}`"
            >
              {{ hostStatusText(host) }}
            </span>
          </div>
          <span
            v-if="host.id === selectedHostId"
            class="agent-host-selected-pill"
          >
            {{ t("hostSelectedBadge") }}
          </span>
        </div>

        <p v-if="host.description" class="agent-host-desc">
          {{ host.description }}
        </p>

        <div class="agent-host-metrics">
          <span>{{
            t("hostConcurrency", {
              active: host.activeRuns,
              max: host.maxConcurrentRuns
            })
          }}</span>
          <span>{{
            t("hostQueue", {
              queued: host.queuedRuns,
              max: host.maxQueueSize
            })
          }}</span>
          <span>{{
            t("hostProjectLimit", { max: host.maxProjectsPerUser })
          }}</span>
          <span
            v-if="host.id === selectedHostId && latencyMs !== undefined"
            class="agent-host-rtt"
          >
            {{ t("latencyValue", { ms: latencyMs }) }}
          </span>
        </div>

        <div class="agent-host-actions">
          <button
            v-if="host.id !== selectedHostId"
            type="button"
            class="agent-host-btn is-primary"
            :disabled="!host.selectable || busy"
            @click="emit('selectHost', host.id)"
          >
            {{
              selectingHostId === host.id
                ? t("hostSelecting")
                : t("hostSelectAction")
            }}
          </button>
          <button
            v-if="host.id === selectedHostId && host.selectable"
            type="button"
            class="agent-host-btn"
            :disabled="busy"
            @click="emit('testConnection', host.id)"
          >
            {{ testing ? t("testing") : t("testConnection") }}
          </button>
          <button
            type="button"
            class="agent-host-btn"
            :disabled="host.healthStatus === 'offline'"
            @click="emit('manageProjects', host)"
          >
            {{ t("manageProjects") }}
          </button>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.agent-hosts-card {
  display: grid;
  gap: 14px;
  padding: 17px;
  border: 1px solid var(--theme-line);
  border-radius: 13px;
  background: var(--surface-raised);
}

.agent-hosts-header h3 {
  margin: 4px 0 0;
  font-size: 16px;
  font-weight: 650;
}

.agent-hosts-header p {
  margin: 6px 0 0;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.6;
}

.agent-hosts-kicker {
  color: var(--text-tertiary);
  font-size: 11px;
}

.agent-host-warning {
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, #d97706 45%, var(--theme-line));
  border-radius: 10px;
  background: color-mix(in srgb, #f59e0b 12%, var(--surface-main));
  color: var(--text-primary);
  font-size: 12px;
  line-height: 1.6;
}

.agent-hosts-empty {
  margin: 0;
  padding: 12px 0;
  color: var(--text-tertiary);
  font-size: 13px;
}

.agent-hosts-grid {
  display: grid;
  gap: 10px;
}

.agent-host-item {
  display: grid;
  gap: 10px;
  padding: 13px 14px;
  border: 1px solid var(--theme-line);
  border-radius: 11px;
  background: var(--surface-main);
  transition: border-color 0.16s ease;
}

.agent-host-item.is-selected {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 5%, var(--surface-main));
}

.agent-host-item.is-unavailable {
  opacity: 0.8;
}

.agent-host-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.agent-host-identity {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.agent-host-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex: 0 0 auto;
}

.agent-host-dot.is-online {
  background: #10b981;
}

.agent-host-dot.is-busy {
  background: #f59e0b;
}

.agent-host-dot.is-offline {
  background: #ef4444;
}

.agent-host-region {
  padding: 1px 6px;
  border: 1px solid var(--theme-line);
  border-radius: 5px;
  color: var(--text-tertiary);
  font-size: 11px;
}

.agent-host-status-pill {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
}

.agent-host-status-pill.is-online {
  background: color-mix(in srgb, #10b981 15%, transparent);
  color: #059669;
}

.agent-host-status-pill.is-busy {
  background: color-mix(in srgb, #f59e0b 16%, transparent);
  color: #b45309;
}

.agent-host-status-pill.is-offline {
  background: color-mix(in srgb, #ef4444 15%, transparent);
  color: var(--danger);
}

.agent-host-selected-pill {
  padding: 2px 9px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  color: var(--accent);
  font-size: 11px;
  font-weight: 600;
}

.agent-host-desc {
  margin: 0;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.5;
}

.agent-host-metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  color: var(--text-tertiary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.agent-host-rtt {
  color: var(--text-secondary);
}

.agent-host-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.agent-host-btn {
  min-height: 31px;
  padding: 5px 11px;
  border: 1px solid var(--theme-line);
  border-radius: 8px;
  background: var(--surface-raised);
  color: var(--text-primary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.agent-host-btn.is-primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent, #fff);
}

.agent-host-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
