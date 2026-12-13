<script setup lang="ts">
import type {
  AntigravityUsageBucket,
  AntigravityUsageGroup
} from "@deepwrite/contracts/renderer";
import { antigravityTime } from "../composables/antigravityLabels";
import { antigravitySettingsT as t } from "./antigravitySettingsLabels";

const props = defineProps<{
  group: AntigravityUsageGroup;
  precise?: boolean;
}>();

const MODELS_PREFIX = /^Models within this group:\s*/iu;

function quotaGroupSubtitle(description?: string) {
  if (!description) return "";
  if (MODELS_PREFIX.test(description)) {
    const models = description.replace(MODELS_PREFIX, "").trim();
    return models ? t("quotaGroupModels", { models }) : "";
  }
  return description;
}

function quotaPercent(fraction: number) {
  const scale = props.precise ? 10 : 1;
  return Math.round(Math.min(1, Math.max(0, fraction)) * 100 * scale) / scale;
}

function quotaBucketTone(fraction: number) {
  const percent = quotaPercent(fraction);
  if (percent < 20) return "danger";
  if (percent < 50) return "warning";
  return "success";
}

function quotaBucketLabel(bucket: AntigravityUsageBucket) {
  if (bucket.window === "weekly") return t("quotaWindowWeekly");
  if (bucket.window === "5h") return t("quotaWindow5h");
  return bucket.name;
}

function quotaBucketDetail(bucket: AntigravityUsageBucket) {
  if (bucket.resetAt)
    return t("quotaResetAt", { time: antigravityTime(bucket.resetAt) });
  if (bucket.remainingFraction >= 1) return t("quotaFull");
  return bucket.description ?? "";
}
</script>

<template>
  <div class="settings-item antigravity-quota-group">
    <div class="antigravity-quota-group-header">
      <strong>{{ group.name }}</strong>
      <small v-if="quotaGroupSubtitle(group.description)">{{
        quotaGroupSubtitle(group.description)
      }}</small>
    </div>
    <div class="antigravity-quota-buckets">
      <div
        v-for="bucket in group.buckets"
        :key="bucket.id"
        class="antigravity-quota-bucket"
      >
        <div class="antigravity-quota-bucket-head">
          <span class="antigravity-quota-bucket-name">{{
            quotaBucketLabel(bucket)
          }}</span>
          <span
            class="antigravity-quota-percent"
            :data-tone="quotaBucketTone(bucket.remainingFraction)"
            >{{ quotaPercent(bucket.remainingFraction) }}%</span
          >
        </div>
        <div
          class="antigravity-quota-track"
          role="progressbar"
          :aria-valuenow="quotaPercent(bucket.remainingFraction)"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-label="`${group.name} - ${quotaBucketLabel(bucket)}`"
        >
          <div
            class="antigravity-quota-fill"
            :data-tone="quotaBucketTone(bucket.remainingFraction)"
            :style="{
              width: `${quotaPercent(bucket.remainingFraction)}%`
            }"
          />
        </div>
        <small
          v-if="quotaBucketDetail(bucket)"
          class="antigravity-quota-detail"
          >{{ quotaBucketDetail(bucket) }}</small
        >
      </div>
    </div>
  </div>
</template>

<style scoped>
.settings-item.antigravity-quota-group {
  flex-direction: column;
  align-items: stretch;
  gap: 12px;
  cursor: default;
}

.antigravity-quota-group-header {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.antigravity-quota-group-header strong {
  color: var(--text-primary);
  font-size: 0.964286rem;
  font-weight: 590;
}

.antigravity-quota-group-header small {
  color: var(--text-secondary);
  font-size: 0.857143rem;
  line-height: 1.45;
}

.antigravity-quota-buckets {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));
  gap: 10px;
}

.antigravity-quota-bucket {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 11px 13px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 9px;
  background: var(--surface-muted);
}

.antigravity-quota-bucket-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.antigravity-quota-bucket-name {
  overflow-wrap: anywhere;
  color: var(--text-primary);
  font-size: 0.892857rem;
  font-weight: 550;
}

.antigravity-quota-percent {
  font-size: 0.928571rem;
  font-weight: 620;
  font-variant-numeric: tabular-nums;
}

.antigravity-quota-percent[data-tone="success"] {
  color: var(--success);
}

.antigravity-quota-percent[data-tone="warning"] {
  color: var(--warning);
}

.antigravity-quota-percent[data-tone="danger"] {
  color: var(--danger);
}

.antigravity-quota-track {
  width: 100%;
  height: 6px;
  overflow: hidden;
  border-radius: 3px;
  background: var(--surface-selected);
}

.antigravity-quota-fill {
  height: 100%;
  border-radius: 3px;
  background: var(--accent);
  transition: width 160ms ease;
}

.antigravity-quota-fill[data-tone="success"] {
  background: var(--success);
}

.antigravity-quota-fill[data-tone="warning"] {
  background: var(--warning);
}

.antigravity-quota-fill[data-tone="danger"] {
  background: var(--danger);
}

.antigravity-quota-detail {
  color: var(--text-secondary);
  font-size: 0.821429rem;
  line-height: 1.4;
}
</style>
