<script setup lang="ts">
import PlazaPagination from "../shell/PlazaPagination.vue";
import type { useWritingPlaza } from "./useWritingPlaza";
import { modelLabel, WRITING_METRICS, writingT as t } from "./writingLabels";

const props = defineProps<{ plaza: ReturnType<typeof useWritingPlaza> }>();
const { compared, ranking } = props.plaza;
</script>

<template>
  <div v-if="compared.items.length === 0" class="plaza-empty">
    <span>{{ compared.loading ? t("loading") : t("noRanking") }}</span>
  </div>
  <div v-else class="table-wrap">
    <table>
      <thead>
        <tr>
          <th scope="col">{{ t("model") }}</th>
          <th
            v-for="metric in WRITING_METRICS"
            :key="metric.key"
            scope="col"
            :aria-sort="
              ranking.sort !== metric.sort
                ? undefined
                : metric.sort === 'ai_flavor'
                  ? 'ascending'
                  : 'descending'
            "
          >
            <button type="button" @click="plaza.rank({ sort: metric.sort })">
              {{ t(metric.key) }}
              <span v-if="ranking.sort === metric.sort" aria-hidden="true">{{
                metric.sort === "ai_flavor" ? "↑" : "↓"
              }}</span>
            </button>
          </th>
          <th scope="col">{{ t("itemCount") }}</th>
          <th scope="col">{{ t("ratingCount") }}</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in compared.items"
          :key="`${row.modelId}:${row.thinkingLevel}`"
        >
          <td>
            <button type="button" @click="plaza.showModel(row)">
              {{ modelLabel(row) }}
            </button>
            <small>{{ row.provider }}</small>
          </td>
          <template v-if="row.ranked">
            <td v-for="metric in WRITING_METRICS" :key="metric.key">
              {{ row[metric.key] }}
            </td>
          </template>
          <td v-else class="weak" colspan="3">{{ t("notEnough") }}</td>
          <td>{{ row.itemCount }}</td>
          <td>{{ row.ratingCount }}</td>
        </tr>
      </tbody>
    </table>
  </div>
  <PlazaPagination
    :page="compared.page"
    :total-pages="compared.totalPages"
    :total="compared.total"
    :loading="compared.loading"
    @change="plaza.loadCompared"
  />
</template>

<style scoped src="../../agent-team-marketplace/team-plaza.css"></style>
<style scoped>
.table-wrap {
  overflow-x: auto;
  border: 1px solid var(--theme-line-soft);
  border-radius: 12px;
}
table {
  width: 100%;
  border-collapse: collapse;
  background: var(--surface-main);
  font-variant-numeric: tabular-nums;
}
th,
td {
  padding: 12px 14px;
  border-bottom: 1px solid var(--theme-line-soft);
  text-align: right;
  white-space: nowrap;
}
th:first-child,
td:first-child {
  text-align: left;
}
tr:last-child td {
  border-bottom: 0;
}
th {
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
}
th button,
td button {
  border: 0;
  padding: 2px 0;
  color: inherit;
  background: transparent;
  cursor: pointer;
}
th[aria-sort] button {
  color: var(--text-primary);
  font-weight: 650;
}
td button {
  color: var(--text-primary);
  font-weight: 600;
}
td button:hover {
  color: var(--accent);
}
td small {
  margin-left: 8px;
  color: var(--text-tertiary);
}
td.weak {
  color: var(--text-tertiary);
}
</style>
