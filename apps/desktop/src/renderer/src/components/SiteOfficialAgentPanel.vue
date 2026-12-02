<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  DEFAULT_OFFICIAL_AGENT_GATEWAY_URL,
  type OfficialAgentConnectionStatus,
  type OfficialAgentModel
} from "@deepwrite/contracts/renderer";
import { createScopedTranslator, locale } from "../i18n";
import { useOfficialAgentSetup } from "../composables/useOfficialAgentSetup";
import { uiMessage } from "../ui-feedback";
import AppIcon from "./AppIcon.vue";

import { officialAgentPanelT as t } from "../composables/officialAgentPanelLabels";
const reasoningT = createScopedTranslator("workspace.conversationModelOptions");

const {
  api,
  state,
  busy,
  saving,
  refreshing,
  testing,
  saveConfig,
  clearApiKey,
  refresh,
  testConnection,
  setModelEnabled
} = useOfficialAgentSetup(
  () => true,
  (key, params) => t(key as never, params)
);

const apiKeyDraft = ref("");
const gatewayUrlDraft = ref(DEFAULT_OFFICIAL_AGENT_GATEWAY_URL);
const gatewayEdited = ref(false);

watch(
  () => state.value?.gatewayUrl,
  (url) => {
    if (!url) return;
    if (!gatewayEdited.value) {
      gatewayUrlDraft.value = url;
    }
  },
  { immediate: true }
);

const hasApiKey = computed(() => Boolean(state.value?.hasApiKey));
const models = computed<OfficialAgentModel[]>(() => state.value?.models ?? []);
const disabledSet = computed(
  () => new Set(state.value?.disabledModelIds ?? [])
);
const enabledModelCount = computed(
  () => models.value.filter((model) => !disabledSet.value.has(model.id)).length
);

const connectionStatus = computed<OfficialAgentConnectionStatus>(
  () => state.value?.connectionStatus ?? "disconnected"
);

const connectionStatusLabel = computed(() => {
  switch (connectionStatus.value) {
    case "connected":
      return t("statusConnected");
    case "connecting":
      return t("statusConnecting");
    case "error":
      return t("statusError");
    default:
      return t("statusDisconnected");
  }
});

const connectionTone = computed(() => {
  switch (connectionStatus.value) {
    case "connected":
      return "success";
    case "connecting":
      return "warning";
    case "error":
      return "danger";
    default:
      return "neutral";
  }
});

const quota = computed(() => state.value?.quota ?? null);

const quotaUsedPercent = computed(() => {
  const current = quota.value;
  if (!current || current.unlimited || current.mode === "unlimited") return 0;
  if (!current.limit || current.limit <= 0) return 0;
  return Math.min(100, Math.max(0, (current.used / current.limit) * 100));
});

function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined) return t("notAvailable");
  return new Intl.NumberFormat(locale.value).format(value);
}

function formatQuotaUnit(
  value: number | null | undefined,
  mode: "tokens" | "requests"
): string {
  if (value === null || value === undefined) return t("notAvailable");
  const formatted = formatCount(value);
  return mode === "tokens"
    ? t("quotaTokensUnit", { value: formatted })
    : t("quotaRequestsUnit", { value: formatted });
}

const quotaPrimaryText = computed(() => {
  const current = quota.value;
  if (!current) return t("notAvailable");
  if (current.unlimited || current.mode === "unlimited") {
    return t("quotaUnlimited");
  }
  return t("quotaRemaining", {
    value: formatQuotaUnit(current.remaining, current.mode)
  });
});

const quotaSecondaryText = computed(() => {
  const current = quota.value;
  if (!current) return t("notAvailable");
  if (current.unlimited || current.mode === "unlimited") {
    return t("quotaUnlimited");
  }
  return t("quotaUsedTotalValue", {
    used: formatQuotaUnit(current.used, current.mode),
    total: formatQuotaUnit(current.limit, current.mode)
  });
});

const quotaHintText = computed(() => {
  const current = quota.value;
  if (!current) {
    return hasApiKey.value ? t("quotaUnavailable") : t("quotaNotConfigured");
  }
  if (current.unlimited || current.mode === "unlimited") {
    return t("quotaUnlimitedHint");
  }
  return t("quotaPercentUsed", {
    percent: quotaUsedPercent.value.toFixed(1)
  });
});

function formatThoughtLevel(level: { id: string; name: string }): string {
  switch (level.id) {
    case "low":
      return reasoningT("low");
    case "medium":
      return reasoningT("medium");
    case "high":
      return reasoningT("high");
    case "xhigh":
      return reasoningT("extraHigh");
    default:
      return level.name;
  }
}

function isModelEnabled(modelId: string): boolean {
  return !disabledSet.value.has(modelId);
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function handleGatewayInput(): void {
  gatewayEdited.value = true;
}

async function handleSubmitConfig(): Promise<void> {
  const trimmedGateway = gatewayUrlDraft.value.trim();
  const trimmedKey = apiKeyDraft.value.trim();
  if (!trimmedGateway || !isValidHttpUrl(trimmedGateway)) {
    uiMessage.warning(t("invalidGatewayUrl"));
    return;
  }
  const currentGateway =
    state.value?.gatewayUrl ?? DEFAULT_OFFICIAL_AGENT_GATEWAY_URL;
  if (!trimmedKey && !hasApiKey.value && trimmedGateway === currentGateway) {
    uiMessage.warning(t("enterApiKeyOrGateway"));
    return;
  }
  const updated = await saveConfig({
    gatewayUrl: trimmedGateway,
    ...(trimmedKey ? { apiKey: trimmedKey } : {})
  });
  if (updated) {
    apiKeyDraft.value = "";
    gatewayUrlDraft.value = updated.gatewayUrl;
    gatewayEdited.value = false;
  }
}

async function handleClearKey(): Promise<void> {
  const updated = await clearApiKey();
  if (updated) {
    apiKeyDraft.value = "";
  }
}

async function handleToggleModel(model: OfficialAgentModel): Promise<void> {
  await setModelEnabled(model.id, !isModelEnabled(model.id));
}
</script>

<template>
  <section class="official-agent-panel" aria-labelledby="official-agent-title">
    <header class="official-agent-header">
      <div>
        <span class="official-agent-kicker">
          <AppIcon name="sparkles" :size="15" />
          {{ t("kicker") }}
        </span>
        <h2 id="official-agent-title">{{ t("title") }}</h2>
        <p>{{ t("description") }}</p>
      </div>
      <div class="official-agent-header-actions">
        <button
          class="official-agent-action-btn"
          type="button"
          :disabled="busy || !api"
          @click="refresh()"
        >
          <AppIcon name="refresh" :size="15" />
          {{ refreshing ? t("refreshing") : t("refresh") }}
        </button>
        <button
          class="official-agent-action-btn is-primary"
          type="button"
          :disabled="busy || !api || !hasApiKey"
          @click="testConnection()"
        >
          <AppIcon name="globe" :size="15" />
          {{ testing ? t("testing") : t("testConnection") }}
        </button>
      </div>
    </header>

    <section
      class="official-agent-card official-agent-credentials-card"
      :class="{ 'is-configured': hasApiKey }"
      :aria-label="t('credentialsTitle')"
    >
      <div class="official-agent-card-status">
        <span class="official-agent-card-icon">
          <AppIcon name="sparkles" :size="20" />
        </span>
        <div class="official-agent-card-copy">
          <strong>{{ t("credentialsTitle") }}</strong>
          <small>
            {{
              hasApiKey
                ? state?.keyName
                  ? t("keyConfiguredHint", { name: state.keyName })
                  : t("keyConfiguredDefaultHint")
                : t("keyNotConfiguredHint")
            }}
          </small>
        </div>
        <span
          class="official-agent-badge"
          :class="{ 'is-configured': hasApiKey }"
        >
          {{ hasApiKey ? t("configured") : t("notConfigured") }}
        </span>
      </div>

      <form class="official-agent-form" @submit.prevent="handleSubmitConfig">
        <label class="official-agent-field">
          <span>{{ t("apiKeyLabel") }}</span>
          <input
            v-model="apiKeyDraft"
            type="password"
            autocomplete="new-password"
            autocapitalize="off"
            :spellcheck="false"
            :placeholder="
              hasApiKey
                ? t('apiKeyPlaceholder')
                : t('apiKeyRequiredPlaceholder')
            "
            :disabled="busy || !api"
          />
        </label>

        <label class="official-agent-field">
          <span>{{ t("gatewayUrlLabel") }}</span>
          <input
            v-model="gatewayUrlDraft"
            type="url"
            autocomplete="off"
            autocapitalize="off"
            :spellcheck="false"
            :placeholder="t('gatewayUrlPlaceholder')"
            :disabled="busy || !api"
            @input="handleGatewayInput"
          />
          <small>{{ t("gatewayUrlHint") }}</small>
        </label>

        <div class="official-agent-form-actions">
          <button
            v-if="hasApiKey"
            class="official-agent-action-btn"
            type="button"
            :disabled="busy || !api"
            @click="handleClearKey"
          >
            {{ t("clearKey") }}
          </button>
          <button
            class="official-agent-action-btn is-primary"
            type="submit"
            :disabled="busy || !api"
          >
            {{
              saving ? t("saving") : hasApiKey ? t("saveConfig") : t("saveKey")
            }}
          </button>
        </div>
      </form>
    </section>

    <section
      class="official-agent-card official-agent-status-card"
      :aria-label="t('statusAndQuotaTitle')"
    >
      <div class="official-agent-metrics-grid">
        <div class="official-agent-metric">
          <span>{{ t("connectionStatusLabel") }}</span>
          <strong
            class="official-agent-status-pill"
            :data-tone="connectionTone"
          >
            {{ connectionStatusLabel }}
          </strong>
        </div>
        <div class="official-agent-metric">
          <span>{{ t("latencyLabel") }}</span>
          <strong>
            {{
              state?.latencyMs !== undefined
                ? t("latencyValue", { ms: state.latencyMs })
                : t("notAvailable")
            }}
          </strong>
        </div>
        <div class="official-agent-metric">
          <span>{{ t("maxConcurrencyLabel") }}</span>
          <strong>
            {{
              state?.maxConcurrentRuns !== undefined
                ? t("maxConcurrencyValue", { count: state.maxConcurrentRuns })
                : t("notAvailable")
            }}
          </strong>
        </div>
      </div>

      <div class="official-agent-quota-block">
        <div class="official-agent-quota-heading">
          <div>
            <span>{{ t("quotaLabel") }}</span>
            <strong>{{ quotaPrimaryText }}</strong>
          </div>
          <div>
            <span>{{ t("quotaUsedTotal") }}</span>
            <strong>{{ quotaSecondaryText }}</strong>
          </div>
        </div>

        <div
          v-if="quota && !quota.unlimited && quota.mode !== 'unlimited'"
          class="official-agent-quota-track"
          role="progressbar"
          :aria-label="t('quotaProgressLabel')"
          :aria-valuenow="Math.round(quotaUsedPercent)"
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <span :style="{ width: `${quotaUsedPercent}%` }" />
        </div>

        <small class="official-agent-quota-hint">{{ quotaHintText }}</small>
      </div>

      <div
        v-if="state?.lastError"
        class="official-agent-error-banner"
        role="alert"
      >
        <strong>{{ t("lastErrorLabel") }}</strong>
        <span>{{ state.lastError }}</span>
      </div>
    </section>

    <section
      class="official-agent-card official-agent-models-card"
      aria-labelledby="official-agent-models-title"
    >
      <header>
        <div>
          <span>{{ t("modelsKicker") }}</span>
          <h3 id="official-agent-models-title">{{ t("modelsTitle") }}</h3>
        </div>
        <span>
          {{
            models.length
              ? t("modelsCount", {
                  enabled: enabledModelCount,
                  total: models.length
                })
              : t("awaitingModels")
          }}
        </span>
      </header>

      <article
        v-for="model in models"
        :key="model.id"
        class="official-agent-model-row"
      >
        <span class="official-agent-model-logo">
          {{ model.name.slice(0, 1).toUpperCase() }}
        </span>
        <div class="official-agent-model-details">
          <div class="official-agent-model-title-row">
            <strong :title="model.name">{{ model.name }}</strong>
            <span
              class="official-agent-model-state"
              :class="{ 'is-disabled': !isModelEnabled(model.id) }"
            >
              {{
                isModelEnabled(model.id)
                  ? t("modelStatusEnabled")
                  : t("modelStatusDisabled")
              }}
            </span>
          </div>
          <code class="official-agent-model-id" :title="model.id">{{
            model.id
          }}</code>
          <div
            v-if="model.thoughtLevels.length"
            class="official-agent-thought-tags"
          >
            <span
              v-for="level in model.thoughtLevels"
              :key="level.id"
              class="official-agent-thought-tag"
            >
              {{ formatThoughtLevel(level) }}
            </span>
          </div>
        </div>
        <div class="official-agent-model-actions">
          <button
            class="official-agent-toggle"
            type="button"
            role="switch"
            :aria-checked="isModelEnabled(model.id)"
            :aria-label="t('modelToggleLabel', { name: model.name })"
            :disabled="busy || !api"
            @click="handleToggleModel(model)"
          >
            <span />
          </button>
        </div>
      </article>

      <p v-if="models.length === 0" class="official-agent-empty">
        {{ hasApiKey ? t("emptyNoModels") : t("emptyNoKey") }}
      </p>
    </section>
  </section>
</template>

<style scoped>
.official-agent-panel {
  display: grid;
  gap: 18px;
  color: var(--text-primary);
}

.official-agent-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
}

.official-agent-kicker {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-tertiary);
  font-size: 12px;
}

.official-agent-header h2,
.official-agent-models-card h3 {
  margin: 0;
  font-weight: 650;
}

.official-agent-header h2 {
  margin-top: 6px;
  font-size: 22px;
}

.official-agent-header p {
  max-width: 680px;
  margin: 8px 0 0;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.65;
}

.official-agent-header-actions {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}

.official-agent-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 34px;
  padding: 0 13px;
  border: 1px solid var(--theme-line);
  border-radius: 8px;
  background: var(--surface-raised);
  color: var(--text-secondary);
  font: inherit;
  cursor: pointer;
}

.official-agent-action-btn.is-primary {
  border-color: color-mix(in srgb, var(--text-primary) 82%, transparent);
  background: var(--text-primary);
  color: var(--surface-main);
}

.official-agent-action-btn:disabled {
  cursor: default;
  opacity: 0.55;
}

.official-agent-card {
  overflow: hidden;
  border: 1px solid var(--theme-line);
  border-radius: 13px;
  background: var(--surface-raised);
}

.official-agent-credentials-card {
  padding: 16px;
}

.official-agent-credentials-card.is-configured {
  border-color: color-mix(in srgb, var(--accent) 35%, var(--theme-line));
}

.official-agent-card-status {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
}

.official-agent-card-icon {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 10px;
  background: var(--surface-muted);
  color: var(--text-secondary);
}

.official-agent-card-copy {
  display: grid;
  min-width: 0;
  gap: 4px;
}

.official-agent-card-copy small {
  color: var(--text-tertiary);
  font-size: 0.785714rem;
  line-height: 1.5;
}

.official-agent-badge {
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-secondary);
  font-size: 0.714286rem;
  white-space: nowrap;
}

.official-agent-badge.is-configured {
  background: var(--accent-soft);
  color: var(--accent);
}

.official-agent-form {
  display: grid;
  gap: 13px;
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid var(--theme-line-soft);
}

.official-agent-field {
  display: grid;
  gap: 6px;
  color: var(--text-secondary);
  font-size: 0.857143rem;
}

.official-agent-field input {
  width: 100%;
  box-sizing: border-box;
  min-height: 36px;
  padding: 7px 11px;
  border: 1px solid var(--theme-line);
  border-radius: 9px;
  outline: 0;
  background: var(--surface-main);
  color: var(--text-primary);
  font: inherit;
}

.official-agent-field input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.official-agent-field small {
  color: var(--text-tertiary);
  font-size: 0.785714rem;
  line-height: 1.5;
}

.official-agent-form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.official-agent-status-card {
  display: grid;
  gap: 16px;
  padding: 17px;
}

.official-agent-metrics-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.official-agent-metric {
  display: grid;
  gap: 5px;
  padding: 11px 13px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 10px;
  background: var(--surface-main);
}

.official-agent-metric span {
  color: var(--text-tertiary);
  font-size: 11px;
}

.official-agent-metric strong {
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}

.official-agent-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.official-agent-status-pill::before {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--text-tertiary);
  content: "";
}

.official-agent-status-pill[data-tone="success"]::before {
  background: var(--success);
}

.official-agent-status-pill[data-tone="warning"]::before {
  background: var(--warning);
}

.official-agent-status-pill[data-tone="danger"]::before {
  background: var(--danger);
}

.official-agent-quota-block {
  display: grid;
  gap: 8px;
  padding-top: 14px;
  border-top: 1px solid var(--theme-line-soft);
}

.official-agent-quota-heading {
  display: flex;
  align-items: end;
  justify-content: space-between;
  gap: 18px;
}

.official-agent-quota-heading > div {
  display: grid;
  gap: 4px;
}

.official-agent-quota-heading > div:last-child {
  text-align: right;
}

.official-agent-quota-heading span,
.official-agent-quota-hint {
  color: var(--text-tertiary);
  font-size: 11px;
  line-height: 1.5;
}

.official-agent-quota-heading strong {
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}

.official-agent-quota-track {
  height: 7px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--surface-muted);
}

.official-agent-quota-track span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--accent);
  transition: width 0.2s ease;
}

.official-agent-error-banner {
  display: grid;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--danger) 35%, var(--theme-line));
  border-radius: 9px;
  background: color-mix(in srgb, var(--danger) 8%, var(--surface-main));
  color: var(--danger);
  font-size: 12px;
  line-height: 1.5;
}

.official-agent-models-card > header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 15px 17px;
  border-bottom: 1px solid var(--theme-line-soft);
}

.official-agent-models-card > header span {
  color: var(--text-tertiary);
  font-size: 11px;
}

.official-agent-models-card h3 {
  margin-top: 3px;
  font-size: 15px;
}

.official-agent-model-row {
  display: grid;
  grid-template-columns: 38px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  min-height: 76px;
  padding: 13px 17px;
}

.official-agent-model-row + .official-agent-model-row {
  border-top: 1px solid var(--theme-line-soft);
}

.official-agent-model-logo {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 10px;
  background: var(--surface-muted);
  color: var(--text-secondary);
  font-size: 13px;
  font-weight: 700;
}

.official-agent-model-details {
  display: grid;
  min-width: 0;
  gap: 5px;
}

.official-agent-model-title-row {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 8px;
}

.official-agent-model-title-row strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.official-agent-model-state {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 10px;
}

.official-agent-model-state.is-disabled {
  background: var(--surface-muted);
  color: var(--text-tertiary);
}

.official-agent-model-id {
  overflow: hidden;
  color: var(--text-tertiary);
  font-family: var(--code-font);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.official-agent-thought-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.official-agent-thought-tag {
  padding: 2px 7px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 6px;
  background: var(--surface-main);
  color: var(--text-secondary);
  font-size: 11px;
}

.official-agent-model-actions {
  display: flex;
  align-items: center;
}

.official-agent-toggle {
  position: relative;
  width: 38px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--surface-muted);
  cursor: pointer;
  transition: background 0.18s ease;
}

.official-agent-toggle span {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--text-tertiary);
  transition:
    transform 0.18s ease,
    background 0.18s ease;
}

.official-agent-toggle[aria-checked="true"] {
  background: var(--accent-soft);
}

.official-agent-toggle[aria-checked="true"] span {
  background: var(--accent);
  transform: translateX(16px);
}

.official-agent-toggle:disabled {
  cursor: default;
  opacity: 0.55;
}

.official-agent-toggle:focus-visible {
  outline: 0;
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.official-agent-empty {
  margin: 0;
  padding: 24px 17px;
  color: var(--text-tertiary);
  font-size: 12px;
  text-align: center;
}

@media (max-width: 720px) {
  .official-agent-header {
    display: grid;
  }

  .official-agent-header-actions {
    justify-self: start;
    justify-content: flex-start;
  }

  .official-agent-metrics-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .official-agent-quota-heading {
    display: grid;
  }

  .official-agent-quota-heading > div:last-child {
    text-align: left;
  }
}
</style>
