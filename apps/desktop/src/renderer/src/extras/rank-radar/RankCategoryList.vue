<script setup lang="ts">
import type {
  RankBoardDefinition,
  RankCategorySummary
} from "@deepwrite/contracts";
import { computed } from "vue";
import AppIcon from "../../components/AppIcon.vue";
import { createScopedTranslator } from "../../i18n";
import {
  formatCount,
  formatPercent,
  formatPoints,
  formatShare,
  type RankSort
} from "./rankFormat";

const props = defineProps<{
  definition: RankBoardDefinition;
  categories: readonly RankCategorySummary[];
  selectedId: string;
  baselineDays: number | null;
}>();
const emit = defineEmits<{ select: [categoryId: string] }>();
const sort = defineModel<RankSort>("sort", { required: true });
const t = createScopedTranslator("extras.rankRadar");

const monthly = computed(() => props.definition.compares === "month");
const columns = computed(() => {
  const top = {
    count: String(props.definition.headSize),
    metric: t(props.definition.metric)
  };
  return [
    {
      id: "heat" as const,
      label: t(monthly.value ? "share" : "heat", top)
    },
    monthly.value
      ? {
          id: "change" as const,
          label: t("monthChange"),
          hint: t("monthChangeHint")
        }
      : {
          id: "change" as const,
          label: t("change", { days: String(props.baselineDays ?? 7) })
        },
    { id: "entry" as const, label: t("entry", top) }
  ];
});
const largest = computed(() =>
  Math.max(1, ...props.categories.map(({ heat }) => heat))
);
</script>

<template>
  <section class="rank-card" :aria-label="t('categories')">
    <div class="rank-scroll transient-scrollbar">
      <div class="rank-head rank-cats">
        <span>{{ t("categories") }}</span>
        <button
          v-for="column in columns"
          :key="column.id"
          type="button"
          :aria-pressed="sort === column.id"
          :title="column.hint"
          @click="sort = column.id"
        >
          {{ column.label }}
          <AppIcon v-if="sort === column.id" name="chevron-down" :size="11" />
        </button>
      </div>
      <button
        v-for="item in categories"
        :key="item.categoryId"
        class="rank-row rank-cats"
        :class="{ 'is-selected': item.categoryId === selectedId }"
        type="button"
        :aria-pressed="item.categoryId === selectedId"
        @click="emit('select', item.categoryId)"
      >
        <span>{{ item.categoryName }}</span>
        <span class="rank-heat">
          <i :style="{ width: `${(item.heat / largest) * 100}%` }" />
          <span>{{
            monthly ? formatShare(item.heatShare) : formatCount(item.heat)
          }}</span>
        </span>
        <span
          class="rank-num"
          :class="{ 'rank-soft': !item.heatChange || item.heatChange < 0 }"
          >{{
            monthly
              ? formatPoints(item.heatChange)
              : formatPercent(item.heatChange)
          }}</span
        >
        <span class="rank-num rank-soft">{{
          item.entryScore === null
            ? t("fewBooks", { count: String(item.bookCount) })
            : formatCount(item.entryScore)
        }}</span>
      </button>
    </div>
  </section>
</template>
