<script setup lang="ts">
import type { OfficialAgentTransferPolicy } from "@deepwrite/contracts/renderer";
import { computed } from "vue";
import { createScopedTranslator, locale } from "../i18n";
import {
  formatModelTokenPrices,
  type ModelTokenPrices
} from "../utils/officialAgentMoney";

const t = createScopedTranslator("workspace.conversationModelOptions");
const props = defineProps<{
  prices: ModelTokenPrices;
  policy?: OfficialAgentTransferPolicy | null | undefined;
  compact?: boolean;
}>();
const rates = computed(() =>
  formatModelTokenPrices(props.prices, locale.value, props.policy)
);
</script>

<template>
  <span
    v-if="rates"
    class="model-prices"
    :class="{ 'is-compact': compact }"
    :title="t('priceUnit')"
  >
    <span
      >{{ t(compact ? "priceIn" : "priceInput") }}
      <b>{{ rates.input }}</b></span
    >
    <span
      >{{ t(compact ? "priceOut" : "priceOutput") }}
      <b>{{ rates.output }}</b></span
    >
  </span>
</template>

<style scoped>
.model-prices {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 12px;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.model-prices.is-compact {
  column-gap: 7px;
  color: var(--text-tertiary);
  font-size: 0.6875rem;
}

.model-prices b {
  color: var(--text-primary);
  font-weight: 550;
}

.model-prices.is-compact b {
  color: inherit;
  font-weight: inherit;
}
</style>
