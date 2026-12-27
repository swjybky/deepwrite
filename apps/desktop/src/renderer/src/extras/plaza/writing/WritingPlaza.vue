<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import type {
  MarketplaceSession,
  PlazaSort,
  PlazaWritingSummary
} from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../../../api/deepwrite";
import AppIcon from "../../../components/AppIcon.vue";
import PopupSelect from "../../../components/PopupSelect.vue";
import { requireMarketplaceLogin } from "../../../stores/marketplaceLoginPrompt";
import type { PopupSelectValue } from "../../../types/popupSelect";
import { sharedT } from "../plazaLabels";
import PlazaPagination from "../shell/PlazaPagination.vue";
import { useWritingPlaza } from "./useWritingPlaza";
import WritingCompare from "./WritingCompare.vue";
import {
  modelLabel,
  modelOptions,
  WRITING_METRICS,
  writingT as t
} from "./writingLabels";
import WritingReader from "./WritingReader.vue";

const props = defineProps<{
  /** False while the plaza shows something else; the page is kept. */
  active: boolean;
  session: MarketplaceSession | null;
}>();

const plaza = useWritingPlaza(() => deepwriteApi()?.plaza);
const { view, filters, samples, liking } = plaza;
const root = ref<HTMLElement>();
const reading = shallowRef<string | null>(null);
let listScroll = 0;

const models = computed(() => {
  const options = modelOptions(plaza.providers.value);
  const listed = options.some(({ value }) => value === filters.modelId);
  return [
    { value: "", label: t("allModels") },
    ...(filters.modelId && !listed
      ? [{ value: filters.modelId, label: filters.modelName }]
      : []),
    ...options
  ];
});
const sorts = computed(() => [
  { value: "latest", label: t("newest") },
  { value: "likes", label: t("mostLiked") },
  { value: "ai_flavor", label: t("lowestAiFlavor") },
  { value: "fluency", label: t("mostFluent") },
  { value: "appeal", label: t("mostAppealing") }
]);

watch(
  () => props.active,
  (active) => {
    if (!active) return;
    void plaza.loadModels();
    void plaza.refresh();
  },
  { immediate: true }
);
// Likes and ratings belong to the account.
watch(
  () => props.session?.user?.id,
  () => {
    if (props.active) void plaza.refresh();
  }
);

const scroller = () => root.value?.closest("[data-plaza-scroll]");
async function read(item: PlazaWritingSummary): Promise<void> {
  listScroll = scroller()?.scrollTop ?? 0;
  reading.value = item.id;
  await nextTick();
  scroller()?.scrollTo({ top: 0 });
}
async function back(): Promise<void> {
  reading.value = null;
  await nextTick();
  scroller()?.scrollTo({ top: listScroll });
}
function setModel(value: PopupSelectValue): void {
  const modelId = String(value);
  const modelName =
    models.value.find((option) => option.value === modelId)?.label ?? "";
  void plaza.filter({ modelId, modelName });
}
const like = (item: PlazaWritingSummary) =>
  requireMarketplaceLogin(
    props.session?.authenticated === true,
    () => void plaza.toggleLike(item)
  );
</script>

<template>
  <section ref="root">
    <WritingReader
      v-if="reading"
      :id="reading"
      :session="session"
      @back="back"
      @changed="plaza.patch(reading, $event)"
    />
    <template v-else>
      <form class="plaza-filters" @submit.prevent="plaza.filter({})">
        <div class="view-switch" role="group" :aria-label="t('viewSwitch')">
          <button
            v-for="next in ['samples', 'compare'] as const"
            :key="next"
            type="button"
            :aria-pressed="view === next"
            @click="plaza.show(next)"
          >
            {{ t(next) }}
          </button>
        </div>
        <template v-if="view === 'samples'">
          <label class="search-field">
            <AppIcon name="search" :size="16" />
            <input
              v-model="filters.query"
              :placeholder="t('search')"
              :aria-label="t('search')"
              maxlength="256"
            />
          </label>
          <PopupSelect
            :model-value="filters.modelId"
            :options="models"
            :accessible-label="t('modelFilter')"
            variant="compact"
            @update:model-value="setModel"
          />
          <PopupSelect
            :model-value="filters.sort"
            :options="sorts"
            :accessible-label="sharedT('sortFilter')"
            variant="compact"
            @update:model-value="plaza.filter({ sort: $event as PlazaSort })"
          />
          <button class="primary-button compact" type="submit">
            {{ sharedT("search") }}
          </button>
        </template>
        <label v-else class="level-switch">
          <input
            type="checkbox"
            :checked="plaza.ranking.byLevel"
            @change="
              plaza.rank({
                byLevel: ($event.target as HTMLInputElement).checked
              })
            "
          />
          {{ t("byLevel") }}
        </label>
      </form>

      <WritingCompare v-if="view === 'compare'" :plaza="plaza" />
      <template v-else>
        <div v-if="samples.items.length === 0" class="plaza-empty">
          <span>{{ samples.loading ? t("loading") : t("noSamples") }}</span>
        </div>
        <div v-else class="team-grid">
          <article
            v-for="item in samples.items"
            :key="item.id"
            class="team-card"
            :aria-label="item.title"
          >
            <span class="badge model">{{ modelLabel(item.writing) }}</span>
            <button class="card-title" type="button" @click="read(item)">
              {{ item.title }}
            </button>
            <p class="excerpt">{{ item.excerpt }}</p>
            <dl class="scores">
              <div v-for="metric in WRITING_METRICS" :key="metric.key">
                <dt>{{ t(metric.key) }}</dt>
                <dd>{{ item.ratings[metric.key] ?? "—" }}</dd>
              </div>
            </dl>
            <div class="plaza-row card-actions">
              <button
                type="button"
                class="text-button"
                :aria-pressed="item.likedByMe"
                :aria-label="sharedT('like')"
                :disabled="liking.has(item.id)"
                @click="like(item)"
              >
                <span :class="{ liked: item.likedByMe }">♥</span>
                {{ item.likeCount }}
              </button>
              <span>{{ t("raters", { count: item.ratings.count }) }}</span>
              <span class="details-button">{{ item.ownerName }}</span>
            </div>
          </article>
        </div>
        <PlazaPagination
          :page="samples.page"
          :total-pages="samples.totalPages"
          :total="samples.total"
          :loading="samples.loading"
          @change="plaza.loadSamples"
        />
      </template>
    </template>
  </section>
</template>

<style scoped src="../../agent-team-marketplace/team-plaza.css"></style>
<style scoped src="../../agent-team-marketplace/plaza-browse.css"></style>
<style scoped>
.view-switch {
  display: flex;
  flex: none;
  padding: 3px;
  border-radius: 10px;
  background: var(--surface-muted);
}
.view-switch button {
  border: 0;
  border-radius: 8px;
  padding: 5px 12px;
  color: var(--text-secondary);
  background: transparent;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
}
.view-switch button[aria-pressed="true"] {
  color: var(--text-primary);
  background: var(--surface-raised);
  box-shadow: 0 1px 3px rgb(0 0 0 / 12%);
}
.level-switch {
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--text-primary);
  font-size: 14px;
  cursor: pointer;
}
.level-switch input {
  flex: none;
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--accent);
}
.team-card {
  align-content: start;
  grid-template-rows: auto auto 1fr auto auto;
}
.badge.model {
  max-width: 100%;
  overflow: hidden;
  border: 1px solid var(--theme-line);
  color: var(--text-primary);
  background: transparent;
  text-overflow: ellipsis;
}
.team-card .excerpt {
  min-height: 4.8em;
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
  -webkit-line-clamp: 3;
}
.scores {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin: 0;
}
.scores div {
  display: flex;
  flex-direction: column-reverse;
  gap: 1px;
}
.scores dd {
  margin: 0;
  font-size: 17px;
  font-variant-numeric: tabular-nums;
  font-weight: 650;
}
.scores dt {
  color: var(--text-tertiary);
  font-size: 11px;
  white-space: nowrap;
}
</style>
