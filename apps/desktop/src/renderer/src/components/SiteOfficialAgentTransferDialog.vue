<script setup lang="ts">
import type {
  OfficialAgentModelQuotaSummary,
  OfficialAgentTransferPolicy
} from "@deepwrite/contracts/renderer";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { officialAgentPanelT as t } from "../composables/officialAgentPanelLabels";
import {
  formatCnyAmount,
  formatMicrosDecimal,
  parseDecimalMicros,
  previewCnyToUsd
} from "../utils/officialAgentMoney";

import { hasPendingOfficialAgentTransfer } from "../utils/officialAgentTransfer";

const props = defineProps<{
  tenantId: string;
  pending: boolean;
  modelQuota: OfficialAgentModelQuotaSummary | null;
  fallbackRemainingCny?: number | null | undefined;
  policy: OfficialAgentTransferPolicy;
  returnFocus?: HTMLElement | null | undefined;
}>();

const emit = defineEmits<{
  close: [];
  submit: [amountCny: string];
}>();

const amountDraft = ref("");
const inputRef = ref<HTMLInputElement | null>(null);
let previousFocus: HTMLElement | null = null;

const availableCnyMicros = computed<bigint | null>(() => {
  if (props.modelQuota?.unlimited) return null;
  if (props.modelQuota?.remaining) {
    return parseDecimalMicros(props.modelQuota.remaining);
  }
  if (
    props.fallbackRemainingCny !== null &&
    props.fallbackRemainingCny !== undefined &&
    Number.isFinite(props.fallbackRemainingCny)
  ) {
    return parseDecimalMicros(props.fallbackRemainingCny.toFixed(6));
  }
  return null;
});

const minCnyMicros = computed(
  () => parseDecimalMicros(props.policy.minTransferCny) ?? 1_000_000n
);
const maxCnyMicros = computed(
  () => parseDecimalMicros(props.policy.maxTransferCny) ?? 10_000_000_000n
);

const availableCnyDisplay = computed(() => {
  if (availableCnyMicros.value === null) return "--";
  return `¥${formatMicrosDecimal(availableCnyMicros.value, {
    minDecimals: 2,
    maxDecimals: 2
  })}`;
});

// The legacy transfer fallback is not a published model price.
const preview = computed(() =>
  previewCnyToUsd(amountDraft.value, props.policy.cnyPerUsdMicros ?? 7_200_000)
);

const validationError = computed<string | null>(() => {
  const trimmed = amountDraft.value.trim();
  if (!trimmed) return null;
  const parsed = preview.value;
  if (!parsed) return t("transferInvalidAmount");
  if (hasPendingOfficialAgentTransfer(props.tenantId, parsed.cnyMicros))
    return null;
  if (parsed.usdMicros <= 0n) return t("transferPreviewZero");
  if (
    parsed.cnyMicros < minCnyMicros.value ||
    parsed.cnyMicros > maxCnyMicros.value
  ) {
    return t("transferInvalidAmount");
  }
  if (
    availableCnyMicros.value !== null &&
    parsed.cnyMicros > availableCnyMicros.value
  ) {
    return t("transferInvalidAmount");
  }
  return null;
});

const canSubmit = computed(() => {
  if (props.pending) return false;
  if (!props.policy.enabled || props.modelQuota?.unlimited) return false;
  const parsed = preview.value;
  if (!parsed || parsed.usdMicros <= 0n) return false;
  return validationError.value === null;
});

const quickPresets = ["10", "50", "100"] as const;

function applyPreset(value: string): void {
  if (props.pending) return;
  amountDraft.value = value;
}

function applyAll(): void {
  if (props.pending || availableCnyMicros.value === null) return;
  const capped =
    availableCnyMicros.value > maxCnyMicros.value
      ? maxCnyMicros.value
      : availableCnyMicros.value;
  if (capped <= 0n) return;
  amountDraft.value = formatMicrosDecimal(capped, {
    minDecimals: 2,
    maxDecimals: 6
  });
}

function close(): void {
  if (!props.pending) emit("close");
}

function submit(): void {
  if (!canSubmit.value) return;
  emit("submit", amountDraft.value.trim());
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    close();
  }
}

onMounted(() => {
  document.addEventListener("keydown", onKeydown, true);
  previousFocus =
    props.returnFocus ??
    (document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null);
  inputRef.value?.focus();
});

onBeforeUnmount(() => {
  document.removeEventListener("keydown", onKeydown, true);
  previousFocus?.focus();
});
</script>

<template>
  <Teleport to="body">
    <div
      class="dialog-backdrop agent-transfer-backdrop"
      @mousedown.self="close"
    >
      <form
        class="workspace-dialog agent-transfer-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="agent-transfer-dialog-title"
        :aria-busy="pending"
        @submit.prevent="submit"
      >
        <header>
          <h2 id="agent-transfer-dialog-title">
            {{ t("transferDialogTitle") }}
          </h2>
          <button
            type="button"
            class="dialog-close"
            :aria-label="t('transferDialogClose')"
            :disabled="pending"
            @click="close"
          >
            ×
          </button>
        </header>

        <div class="dialog-content">
          <div class="transfer-summary-grid">
            <div class="transfer-summary-item">
              <span>{{ t("transferCurrentCny") }}</span>
              <strong>{{ availableCnyDisplay }}</strong>
            </div>
            <div class="transfer-summary-item">
              <span>{{ t("transferCurrentRate") }}</span>
              <strong>{{
                t("transferRateFormula", { rate: policy.cnyPerUsd || "7.2" })
              }}</strong>
            </div>
          </div>

          <div class="transfer-field">
            <label for="agent-transfer-amount-input">{{
              t("transferAmountLabel")
            }}</label>
            <input
              id="agent-transfer-amount-input"
              ref="inputRef"
              v-model="amountDraft"
              type="text"
              inputmode="decimal"
              autocomplete="off"
              :placeholder="t('transferAmountPlaceholder')"
              :disabled="pending"
            />
            <div class="transfer-presets">
              <button
                v-for="preset in quickPresets"
                :key="preset"
                type="button"
                class="transfer-preset-btn"
                :disabled="pending"
                @click="applyPreset(preset)"
              >
                {{ formatCnyAmount(preset) }}
              </button>
              <button
                type="button"
                class="transfer-preset-btn"
                :disabled="pending || availableCnyMicros === null"
                @click="applyAll"
              >
                {{ t("transferQuickAll") }}
              </button>
            </div>
            <small class="transfer-range-hint">{{
              t("transferRangeHint", {
                min: policy.minTransferCny,
                max: policy.maxTransferCny
              })
            }}</small>
          </div>

          <div class="transfer-preview-box">
            <span>{{ t("transferPreviewLabel") }}</span>
            <strong>{{ preview ? preview.formattedUsd : "--" }}</strong>
          </div>

          <p v-if="validationError" class="transfer-error" role="alert">
            {{ validationError }}
          </p>

          <div class="transfer-warning" role="note">
            {{ t("transferIrreversibleWarning") }}
          </div>
        </div>

        <footer>
          <button type="button" :disabled="pending" @click="close">
            {{ t("transferCancel") }}
          </button>
          <button class="is-primary" type="submit" :disabled="!canSubmit">
            {{ pending ? t("transferSubmitting") : t("transferSubmit") }}
          </button>
        </footer>
      </form>
    </div>
  </Teleport>
</template>

<style scoped>
.agent-transfer-backdrop {
  z-index: 1200;
  padding: 16px;
}

.agent-transfer-dialog {
  width: min(500px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  border: 1px solid var(--theme-line);
  background: var(--surface-main);
  color: var(--text-primary);
}

h2 {
  font-size: 1.15rem;
}

.dialog-content {
  display: grid;
  gap: 14px;
}

.transfer-summary-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.transfer-summary-item {
  display: grid;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid var(--theme-line);
  border-radius: 10px;
  background: var(--surface-raised);
}

.transfer-summary-item span {
  color: var(--text-tertiary);
  font-size: 11px;
}

.transfer-summary-item strong {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.transfer-field {
  display: grid;
  gap: 8px;
}

.transfer-field label {
  font-size: 13px;
  font-weight: 550;
}

.transfer-field input {
  box-sizing: border-box;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--theme-line);
  border-radius: 9px;
  background: var(--surface-raised);
  color: var(--text-primary);
  font: inherit;
  font-variant-numeric: tabular-nums;
}

.transfer-field input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.transfer-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.transfer-preset-btn {
  min-height: 30px;
  padding: 4px 10px;
  border: 1px solid var(--theme-line);
  border-radius: 7px;
  background: var(--surface-raised);
  color: var(--text-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.transfer-preset-btn:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--text-primary);
}

.transfer-range-hint {
  color: var(--text-tertiary);
  font-size: 11px;
}

.transfer-preview-box {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 12px 14px;
  border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--theme-line));
  border-radius: 10px;
  background: color-mix(in srgb, var(--accent) 6%, var(--surface-raised));
}

.transfer-preview-box span {
  color: var(--text-secondary);
  font-size: 12px;
}

.transfer-preview-box strong {
  color: var(--accent);
  font-size: 20px;
  font-variant-numeric: tabular-nums;
}

.transfer-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
}

.transfer-warning {
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, #d97706 45%, var(--theme-line));
  border-radius: 9px;
  background: color-mix(in srgb, #f59e0b 12%, var(--surface-raised));
  color: var(--text-primary);
  font-size: 12px;
  line-height: 1.6;
}

footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 16px 20px;
}

footer button {
  min-height: 36px;
  padding: 8px 14px;
  border: 1px solid var(--theme-line);
  border-radius: 8px;
  background: var(--surface-raised);
  color: var(--text-primary);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

footer .is-primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent, #fff);
}

button:disabled {
  opacity: 0.55;
  cursor: default;
}
</style>
