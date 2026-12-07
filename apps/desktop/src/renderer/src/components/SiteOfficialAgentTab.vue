<script setup lang="ts">
import type {
  OfficialAgentConfigState,
  OfficialAgentHost,
  OfficialAgentListTransfersInput,
  OfficialAgentTransferHistoryItem,
  OfficialAgentTransferList
} from "@deepwrite/contracts/renderer";
import { computed, ref, watch } from "vue";
import {
  officialAgentConnectionDiagnostic,
  officialAgentPanelT as t
} from "../composables/officialAgentPanelLabels";
import { locale } from "../i18n";
import {
  buildOfficialAgentModelPricingEntries,
  formatCnyAmount,
  formatUsdAmount,
  parseDecimalMicros,
  resolveOfficialAgentPricingRate,
  type OfficialAgentPriceKind
} from "../utils/officialAgentMoney";
import SiteOfficialAgentHostSelector from "./SiteOfficialAgentHostSelector.vue";

const props = defineProps<{
  tokenConfigured: boolean;
  state: OfficialAgentConfigState | undefined;
  selectedHost: OfficialAgentHost | null;
  busy: boolean;
  selectingHostId: string | null;
  testing: boolean;
  togglingModelId: string | null;
  listTransfers: (
    input?: OfficialAgentListTransfersInput
  ) => Promise<OfficialAgentTransferList | undefined>;
}>();

const emit = defineEmits<{
  openTransfer: [];
  selectHost: [hostId: string];
  testConnection: [hostId: string];
  manageProjects: [host: OfficialAgentHost];
  setModelEnabled: [payload: { modelId: string; enabled: boolean }];
}>();

const historyOpen = ref(false);
const historyLoading = ref(false);
const historyItems = ref<OfficialAgentTransferHistoryItem[]>([]);
const historyNextBefore = ref<string | null>(null);

const wallet = computed(() => props.state?.wallet ?? null);
const policy = computed(() => props.state?.transferPolicy ?? null);
const modelQuota = computed(() => props.state?.modelQuota ?? null);
const hasDebt = computed(() => {
  const debt = wallet.value?.debt;
  if (!debt) return false;
  const micros = parseDecimalMicros(debt);
  return micros !== null && micros > 0n;
});

const transferDisabledReason = computed<string | null>(() => {
  if (!props.tokenConfigured || !policy.value) return t("transferDisabledHint");
  if (!policy.value.enabled) return t("transferDisabledHint");
  if (modelQuota.value?.unlimited) return t("transferUnlimitedHint");
  return null;
});

const PRICE_KIND_LABEL_KEY: Record<
  OfficialAgentPriceKind,
  | "modelPriceInput"
  | "modelPriceOutput"
  | "modelPriceCacheRead"
  | "modelPriceCacheWrite"
> = {
  input: "modelPriceInput",
  output: "modelPriceOutput",
  cacheRead: "modelPriceCacheRead",
  cacheWrite: "modelPriceCacheWrite"
};

const disabledModelSet = computed(
  () => new Set(props.state?.disabledModelIds ?? [])
);
const currentHostModels = computed(() => props.state?.models ?? []);
const pricingRate = computed(() =>
  resolveOfficialAgentPricingRate(policy.value)
);
const modelCatalogRows = computed(() =>
  currentHostModels.value.map((model) => ({
    model,
    enabled: !disabledModelSet.value.has(model.id),
    pricingEntries: buildOfficialAgentModelPricingEntries(
      model.pricingUsdPerMillion,
      pricingRate.value
    )
  }))
);
const enabledModelsCount = computed(
  () => modelCatalogRows.value.filter((row) => row.enabled).length
);

function formatDateTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Intl.DateTimeFormat(locale.value, {
    dateStyle: "short",
    timeStyle: "short"
  }).format(new Date(parsed));
}

async function loadTransfers(append = false): Promise<void> {
  if (historyLoading.value) return;
  historyLoading.value = true;
  try {
    const result = await props.listTransfers({
      limit: 20,
      ...(append && historyNextBefore.value
        ? { before: historyNextBefore.value }
        : {})
    });
    if (result) {
      historyItems.value = append
        ? [...historyItems.value, ...result.items]
        : result.items;
      historyNextBefore.value = result.nextBefore;
    }
  } finally {
    historyLoading.value = false;
  }
}

function toggleHistory(): void {
  historyOpen.value = !historyOpen.value;
  if (historyOpen.value) {
    void loadTransfers(false);
  }
}

watch(
  () => props.state?.wallet?.totalCredited,
  () => {
    if (historyOpen.value) {
      void loadTransfers(false);
    }
  }
);
</script>

<template>
  <div class="agent-tab-stack">
    <section v-if="!tokenConfigured" class="agent-need-key-card">
      <h3>{{ t("needKeyTitle") }}</h3>
      <p>{{ t("needKeyDescription") }}</p>
    </section>

    <template v-else>
      <section class="agent-wallet-card" aria-labelledby="agent-wallet-title">
        <div class="agent-wallet-top">
          <div>
            <span class="agent-wallet-kicker">{{ t("walletKicker") }}</span>
            <h3 id="agent-wallet-title">{{ t("walletTitle") }}</h3>
          </div>
          <span
            v-if="wallet"
            class="agent-wallet-status"
            :class="{ 'is-frozen': wallet.status === 'frozen' }"
          >
            {{
              wallet.status === "frozen"
                ? t("walletStatusFrozen")
                : t("walletStatusActive")
            }}
          </span>
        </div>

        <div class="agent-wallet-metrics">
          <div class="agent-wallet-metric is-primary">
            <span>{{ t("walletAvailable") }}</span>
            <strong>{{ formatUsdAmount(wallet?.available) }}</strong>
          </div>
          <div class="agent-wallet-metric">
            <span>{{ t("walletUsed") }}</span>
            <strong>{{ formatUsdAmount(wallet?.used) }}</strong>
          </div>
          <div class="agent-wallet-metric">
            <span>{{ t("walletReserved") }}</span>
            <strong>{{ formatUsdAmount(wallet?.reserved) }}</strong>
          </div>
          <div class="agent-wallet-metric">
            <span>{{ t("walletCredited") }}</span>
            <strong>{{ formatUsdAmount(wallet?.totalCredited) }}</strong>
          </div>
        </div>

        <p v-if="hasDebt && wallet" class="agent-wallet-alert" role="alert">
          {{ t("walletDebt", { amount: formatUsdAmount(wallet.debt) }) }}
        </p>
        <p
          v-if="wallet?.status === 'frozen'"
          class="agent-wallet-alert"
          role="alert"
        >
          {{ t("walletFrozenNotice") }}
        </p>

        <div class="agent-wallet-actions">
          <button
            type="button"
            class="agent-primary-btn"
            :disabled="Boolean(transferDisabledReason) || busy"
            :title="transferDisabledReason ?? undefined"
            @click="emit('openTransfer')"
          >
            {{ t("transferFromModelButton") }}
          </button>
          <button
            type="button"
            class="agent-secondary-btn"
            :aria-expanded="historyOpen"
            @click="toggleHistory"
          >
            {{ t("transferHistoryButton") }}
          </button>
        </div>

        <div v-if="historyOpen" class="agent-transfer-history">
          <h4>{{ t("transferHistoryTitle") }}</h4>
          <p
            v-if="historyLoading && historyItems.length === 0"
            class="agent-history-empty"
          >
            {{ t("transferHistoryLoading") }}
          </p>
          <p v-else-if="historyItems.length === 0" class="agent-history-empty">
            {{ t("transferHistoryEmpty") }}
          </p>
          <ul v-else class="agent-history-list">
            <li
              v-for="item in historyItems"
              :key="item.transferId"
              class="agent-history-row"
            >
              <div class="agent-history-amounts">
                <strong>
                  {{ formatCnyAmount(item.cnyDeducted) }} →
                  {{ formatUsdAmount(item.usdCredited) }}
                </strong>
                <small>{{
                  t("transferHistoryRate", { rate: item.cnyPerUsd })
                }}</small>
              </div>
              <span class="agent-history-time">{{
                formatDateTime(item.createdAt)
              }}</span>
            </li>
          </ul>
          <button
            v-if="historyNextBefore"
            type="button"
            class="agent-secondary-btn"
            :disabled="historyLoading"
            @click="loadTransfers(true)"
          >
            {{ t("transferHistoryLoadMore") }}
          </button>
        </div>
      </section>

      <div v-if="state?.lastError" class="agent-error-banner" role="alert">
        <strong>{{ t("lastErrorLabel") }}</strong>
        <span>{{ officialAgentConnectionDiagnostic(state) }}</span>
      </div>

      <SiteOfficialAgentHostSelector
        :hosts="state?.hosts ?? []"
        :selected-host-id="state?.selectedHostId ?? null"
        :selected-host-unavailable-reason="state?.selectedHostUnavailableReason"
        :selecting-host-id="selectingHostId"
        :testing="testing"
        :latency-ms="state?.latencyMs"
        :busy="busy"
        @select-host="emit('selectHost', $event)"
        @test-connection="emit('testConnection', $event)"
        @manage-projects="emit('manageProjects', $event)"
      />

      <section class="agent-models-card" aria-labelledby="agent-models-title">
        <header class="agent-models-header">
          <div class="agent-models-heading">
            <span class="agent-models-kicker">{{ t("modelsKicker") }}</span>
            <div class="agent-models-title-row">
              <h3 id="agent-models-title">{{ t("modelsTitle") }}</h3>
              <span
                v-if="pricingRate"
                class="agent-models-rate-pill"
                :class="`is-${pricingRate.tone}`"
                :title="t('modelsRateTooltip', { rate: pricingRate.rateText })"
              >
                {{ t("modelsRateBadge", { rate: pricingRate.rateText }) }}
              </span>
            </div>
            <p class="agent-models-subtitle">
              {{
                pricingRate
                  ? t("modelsPricingHint", { rate: pricingRate.rateText })
                  : t("modelsPricingHintUsdOnly")
              }}
            </p>
          </div>
          <span class="agent-models-count">
            {{
              currentHostModels.length > 0
                ? t("modelsCount", {
                    enabled: enabledModelsCount,
                    total: currentHostModels.length
                  })
                : t("awaitingModels")
            }}
          </span>
        </header>

        <article
          v-for="row in modelCatalogRows"
          :key="row.model.id"
          class="agent-model-row"
        >
          <span class="agent-model-logo">{{
            row.model.name.slice(0, 1).toUpperCase()
          }}</span>
          <div class="agent-model-details">
            <div class="agent-model-title-row">
              <strong>{{ row.model.name }}</strong>
              <span
                class="agent-model-pill"
                :class="{ 'is-disabled': !row.enabled }"
              >
                {{
                  row.enabled
                    ? t("modelStatusEnabled")
                    : t("modelStatusDisabled")
                }}
              </span>
              <code class="agent-model-id">{{ row.model.id }}</code>
            </div>
            <div
              v-if="row.pricingEntries"
              class="agent-model-pricing"
              :aria-label="t('modelPricingAriaLabel')"
            >
              <div
                v-for="entry in row.pricingEntries"
                :key="entry.kind"
                class="agent-price-cell"
              >
                <span class="agent-price-label">{{
                  t(PRICE_KIND_LABEL_KEY[entry.kind])
                }}</span>
                <div class="agent-price-values">
                  <template v-if="entry.actualCny !== null">
                    <strong class="agent-price-cny">{{
                      entry.actualCny
                    }}</strong>
                    <span class="agent-price-arrow" aria-hidden="true">→</span>
                    <span class="agent-price-usd">{{ entry.officialUsd }}</span>
                  </template>
                  <strong v-else class="agent-price-cny">{{
                    entry.officialUsd
                  }}</strong>
                </div>
              </div>
            </div>
            <div
              v-if="row.model.thoughtLevels.length"
              class="agent-thought-chips"
            >
              <span
                v-for="level in row.model.thoughtLevels"
                :key="level.id"
                class="agent-thought-chip"
              >
                {{ level.name }}
              </span>
            </div>
          </div>
          <button
            class="agent-model-toggle"
            type="button"
            role="switch"
            :aria-checked="row.enabled"
            :aria-label="t('modelToggleLabel', { name: row.model.name })"
            :disabled="busy || togglingModelId === row.model.id"
            @click="
              emit('setModelEnabled', {
                modelId: row.model.id,
                enabled: !row.enabled
              })
            "
          >
            <span />
          </button>
        </article>

        <p v-if="currentHostModels.length === 0" class="agent-models-empty">
          {{
            state?.selectedHostUnavailableReason
              ? t("emptyHostUnavailable")
              : !selectedHost
                ? t("emptyNoSelectedHost")
                : t("emptyNoModels")
          }}
        </p>
      </section>
    </template>
  </div>
</template>

<style scoped>
.agent-tab-stack {
  display: grid;
  gap: 16px;
}

.agent-need-key-card,
.agent-wallet-card,
.agent-models-card {
  border: 1px solid var(--theme-line);
  border-radius: 13px;
  background: var(--surface-raised);
}

.agent-need-key-card {
  padding: 20px;
}

.agent-need-key-card h3 {
  margin: 0;
  font-size: 16px;
}

.agent-need-key-card p {
  margin: 8px 0 0;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.6;
}

.agent-wallet-card {
  display: grid;
  gap: 14px;
  padding: 17px;
}

.agent-wallet-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.agent-wallet-kicker {
  color: var(--text-tertiary);
  font-size: 11px;
}

.agent-wallet-top h3 {
  margin: 4px 0 0;
  font-size: 16px;
  font-weight: 650;
}

.agent-wallet-status {
  padding: 2px 9px;
  border-radius: 999px;
  background: color-mix(in srgb, #10b981 15%, transparent);
  color: #059669;
  font-size: 11px;
  font-weight: 600;
}

.agent-wallet-status.is-frozen {
  background: color-mix(in srgb, var(--danger) 15%, transparent);
  color: var(--danger);
}

.agent-wallet-metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 10px;
}

.agent-wallet-metric {
  display: grid;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid var(--theme-line);
  border-radius: 10px;
  background: var(--surface-main);
}

.agent-wallet-metric.is-primary {
  border-color: color-mix(in srgb, var(--accent) 35%, var(--theme-line));
}

.agent-wallet-metric span {
  color: var(--text-tertiary);
  font-size: 11px;
}

.agent-wallet-metric strong {
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}

.agent-wallet-metric.is-primary strong {
  color: var(--accent);
}

.agent-wallet-alert,
.agent-error-banner {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--danger) 40%, var(--theme-line));
  border-radius: 10px;
  background: color-mix(in srgb, var(--danger) 8%, var(--surface-raised));
  color: var(--danger);
  font-size: 12px;
}

.agent-error-banner {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.agent-wallet-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.agent-primary-btn,
.agent-secondary-btn {
  min-height: 34px;
  padding: 7px 14px;
  border-radius: 8px;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.agent-primary-btn {
  border: 1px solid var(--accent);
  background: var(--accent);
  color: var(--on-accent, #fff);
}

.agent-secondary-btn {
  border: 1px solid var(--theme-line);
  background: var(--surface-main);
  color: var(--text-primary);
}

.agent-primary-btn:disabled,
.agent-secondary-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.agent-transfer-history {
  display: grid;
  gap: 10px;
  padding-top: 12px;
  border-top: 1px solid var(--theme-line);
}

.agent-transfer-history h4 {
  margin: 0;
  font-size: 13px;
}

.agent-history-empty {
  margin: 0;
  color: var(--text-tertiary);
  font-size: 12px;
}

.agent-history-list {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.agent-history-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--theme-line);
  border-radius: 8px;
  background: var(--surface-main);
}

.agent-history-amounts {
  display: grid;
  gap: 2px;
}

.agent-history-amounts strong {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.agent-history-amounts small,
.agent-history-time {
  color: var(--text-tertiary);
  font-size: 11px;
}

.agent-models-card {
  overflow: hidden;
}

.agent-models-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 15px 17px;
  border-bottom: 1px solid var(--theme-line-soft);
}

.agent-models-heading {
  display: grid;
  gap: 3px;
  min-width: 0;
}

.agent-models-kicker {
  color: var(--text-tertiary);
  font-size: 11px;
}

.agent-models-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.agent-models-header h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
}

.agent-models-rate-pill {
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}

.agent-models-rate-pill.is-discount {
  border: 1px solid color-mix(in srgb, var(--accent) 32%, transparent);
  background: color-mix(in srgb, var(--accent) 13%, transparent);
  color: var(--accent);
}

.agent-models-rate-pill.is-standard {
  border: 1px solid var(--theme-line);
  background: var(--surface-main);
  color: var(--text-secondary);
}

.agent-models-subtitle {
  margin: 2px 0 0;
  color: var(--text-tertiary);
  font-size: 11.5px;
  line-height: 1.4;
}

.agent-models-count {
  flex-shrink: 0;
  white-space: nowrap;
  color: var(--text-secondary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.agent-model-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 15px 17px;
  border-bottom: 1px solid var(--theme-line-soft);
}

.agent-model-row:last-of-type {
  border-bottom: 0;
}

.agent-model-logo {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  margin-top: 2px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--accent) 12%, var(--surface-main));
  color: var(--accent);
  font-weight: 700;
  font-size: 14px;
}

.agent-model-details {
  display: grid;
  flex: 1;
  min-width: 0;
  gap: 9px;
}

.agent-model-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.agent-model-id {
  color: var(--text-tertiary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  line-height: 1.3;
  word-break: break-all;
}

.agent-model-pill {
  padding: 1px 7px;
  border-radius: 999px;
  background: color-mix(in srgb, #10b981 15%, transparent);
  color: #059669;
  font-size: 11px;
}

.agent-model-pill.is-disabled {
  background: var(--surface-muted);
  color: var(--text-tertiary);
}

.agent-model-pricing {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border-radius: 10px;
  background: var(--surface-muted);
}

.agent-price-cell {
  position: relative;
  display: grid;
  gap: 3px;
  min-width: 0;
  padding: 9px 12px;
}

.agent-price-cell:not(:first-child)::before {
  position: absolute;
  top: 10px;
  bottom: 10px;
  left: 0;
  width: 1px;
  background: color-mix(in srgb, var(--theme-foreground) 8%, transparent);
  content: "";
}

.agent-price-label {
  color: var(--text-tertiary);
  font-size: 11px;
  line-height: 1.25;
}

.agent-price-values {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px;
  font-variant-numeric: tabular-nums;
  line-height: 1.3;
}

.agent-price-cny {
  color: var(--text-primary);
  font-size: 13px;
  font-weight: 650;
}

.agent-price-arrow {
  color: var(--text-tertiary);
  font-size: 11px;
  opacity: 0.72;
}

.agent-price-usd {
  color: var(--text-secondary);
  font-size: 11.5px;
}

@media (max-width: 820px) {
  .agent-model-pricing {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .agent-price-cell:nth-child(odd)::before {
    display: none;
  }

  .agent-price-cell:nth-child(n + 3)::after {
    position: absolute;
    top: 0;
    right: 12px;
    left: 12px;
    height: 1px;
    background: color-mix(in srgb, var(--theme-foreground) 7%, transparent);
    content: "";
  }
}

.agent-thought-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 0;
}

.agent-thought-chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border: 0;
  border-radius: 6px;
  background: var(--surface-muted);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.35;
}

.agent-model-toggle {
  position: relative;
  width: 38px;
  height: 22px;
  flex: 0 0 auto;
  margin-top: 2px;
  padding: 2px;
  border: 0;
  border-radius: 999px;
  background: var(--surface-muted);
  cursor: pointer;
  transition: background-color 0.16s ease;
}

.agent-model-toggle[aria-checked="true"] {
  background: var(--accent);
}

.agent-model-toggle span {
  display: block;
  width: 18px;
  height: 18px;
  border-radius: 999px;
  background: #fff;
  transition: transform 0.16s ease;
}

.agent-model-toggle[aria-checked="true"] span {
  transform: translateX(16px);
}

.agent-models-empty {
  margin: 0;
  padding: 20px 17px;
  color: var(--text-tertiary);
  font-size: 13px;
}
</style>
