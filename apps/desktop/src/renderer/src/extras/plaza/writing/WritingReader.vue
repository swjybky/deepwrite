<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch } from "vue";
import type {
  MarketplaceSession,
  PlazaApi,
  PlazaScores,
  PlazaWritingDetail,
  PlazaWritingSummary
} from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../../../api/deepwrite";
import { requireMarketplaceLogin } from "../../../stores/marketplaceLoginPrompt";
import { uiMessage } from "../../../ui-feedback";
import { marketplaceAccountError } from "../../../utils/marketplaceAccountError";
import { sharedT } from "../plazaLabels";
import { modelLabel, WRITING_METRICS, writingT as t } from "./writingLabels";

const props = defineProps<{
  id: string;
  /** Opened from the author's own publications, whatever their status. */
  mine?: boolean;
  session: MarketplaceSession | null;
}>();
const emit = defineEmits<{
  back: [];
  changed: [change: Partial<PlazaWritingSummary>];
}>();

const detail = shallowRef<PlazaWritingDetail | null>(null);
const draft = reactive<Partial<PlazaScores>>({});
const busy = ref(false);

const own = computed(
  () =>
    props.mine ||
    (detail.value?.ownerUserId !== undefined &&
      detail.value.ownerUserId === props.session?.user?.id)
);
const paragraphs = computed(
  () =>
    detail.value?.body
      .split(/\r\n|\r|\n/u)
      .map((line) => line.trim())
      .filter(Boolean) ?? []
);
const complete = computed(() =>
  WRITING_METRICS.every(({ key }) => draft[key] !== undefined)
);

let latest = 0;
async function load(): Promise<void> {
  const request = ++latest;
  try {
    const loaded = await deepwriteApi()?.plaza.detail({
      contentType: "writing_sample",
      id: props.id,
      mine: props.mine
    });
    if (request !== latest || loaded?.contentType !== "writing_sample") return;
    detail.value = loaded;
    if (loaded.myRating) Object.assign(draft, loaded.myRating);
  } catch (error) {
    if (request !== latest) return;
    uiMessage.error(marketplaceAccountError(error, t("loadFailed")));
    if (!detail.value) emit("back");
  }
}
// Signing in brings the reader's own like and rating.
watch(
  () => props.session?.user?.id,
  (_, previous) => {
    // Scores set before signing in stay; another account's do not.
    if (previous) for (const { key } of WRITING_METRICS) delete draft[key];
    void load();
  },
  { immediate: true }
);

function change(next: Partial<PlazaWritingSummary>): void {
  if (detail.value) detail.value = { ...detail.value, ...next };
  emit("changed", next);
}

async function copy(): Promise<void> {
  const item = detail.value;
  if (!item) return;
  try {
    await navigator.clipboard.writeText(item.body);
  } catch {
    uiMessage.error(t("copyFailed"));
    return;
  }
  uiMessage.success(t("copied"));
  if (props.mine) return;
  const counted = await deepwriteApi()?.plaza.countDownload({
    contentType: "writing_sample",
    id: item.id
  });
  if (counted) change({ downloadCount: item.downloadCount + 1 });
}

/** One signed-in action at a time. */
function run(
  fallback: string,
  task: (api: PlazaApi, item: PlazaWritingDetail) => Promise<void>
): void {
  requireMarketplaceLogin(props.session?.authenticated === true, async () => {
    const item = detail.value;
    const api = deepwriteApi()?.plaza;
    if (!item || !api || busy.value) return;
    busy.value = true;
    try {
      await task(api, item);
    } catch (error) {
      uiMessage.error(marketplaceAccountError(error, fallback));
    } finally {
      busy.value = false;
    }
  });
}

const like = () =>
  run(sharedT("likeFailed"), async (api, item) => {
    const { liked, likeCount } = await api.like({
      contentType: "writing_sample",
      id: item.id,
      liked: !item.likedByMe
    });
    change({ likedByMe: liked, likeCount });
  });

function setScore(key: keyof PlazaScores, event: Event): void {
  draft[key] = Number((event.target as HTMLInputElement).value);
}

const rate = () =>
  run(t("ratingFailed"), async (api, item) => {
    const { aiFlavor, fluency, appeal } = draft;
    if (aiFlavor === undefined || fluency === undefined || appeal === undefined)
      return;
    change(await api.rate({ id: item.id, aiFlavor, fluency, appeal }));
    uiMessage.success(t(item.myRating ? "ratingChanged" : "rated"));
  });
</script>

<template>
  <div>
    <button type="button" class="back" @click="emit('back')">
      {{ t(mine ? "backToMine" : "back") }}
    </button>
    <div v-if="!detail" class="plaza-empty">
      <span>{{ t("loading") }}</span>
    </div>
    <div v-else class="reader">
      <article>
        <h2>{{ detail.title }}</h2>
        <div class="reader-meta">
          <span class="badge model">{{ modelLabel(detail.writing) }}</span>
          <span>{{ detail.ownerName }}</span>
          <span>{{ new Date(detail.updatedAt).toLocaleDateString() }}</span>
          <span>{{
            t("characters", { count: detail.characterCount.toLocaleString() })
          }}</span>
        </div>
        <div class="reader-actions">
          <button type="button" class="primary-button compact" @click="copy">
            {{ t("copy") }}
          </button>
          <button
            v-if="!mine"
            type="button"
            class="secondary-button compact"
            :aria-label="sharedT('like')"
            :aria-pressed="detail.likedByMe"
            :disabled="busy"
            @click="like"
          >
            <span :class="{ liked: detail.likedByMe }">♥</span>
            {{ detail.likeCount }}
          </button>
        </div>
        <p v-if="detail.overview" class="reader-note">{{ detail.overview }}</p>
        <div class="reader-body">
          <p v-for="(paragraph, index) in paragraphs" :key="index">
            {{ paragraph }}
          </p>
        </div>
      </article>
      <aside class="rating">
        <h3>
          {{ t("average") }}
          <small>{{ t("raters", { count: detail.ratings.count }) }}</small>
        </h3>
        <div v-for="metric in WRITING_METRICS" :key="metric.key" class="score">
          <div>
            <span>
              {{ t(metric.key) }}
              <em v-if="metric.key === 'aiFlavor'">{{ t("lowerIsBetter") }}</em>
            </span>
            <b>{{ detail.ratings[metric.key] ?? "—" }}</b>
          </div>
          <span class="track">
            <i :style="{ width: `${detail.ratings[metric.key] ?? 0}%` }"></i>
          </span>
        </div>
        <form v-if="!own" @submit.prevent="rate">
          <h3>{{ t("myRating") }}</h3>
          <label v-for="metric in WRITING_METRICS" :key="metric.key">
            <span>
              {{ t(metric.key) }}
              <b>{{ draft[metric.key] ?? "—" }}</b>
            </span>
            <input
              type="range"
              min="0"
              max="100"
              :value="draft[metric.key] ?? 50"
              :class="{ unset: draft[metric.key] === undefined }"
              :style="{ '--value': `${draft[metric.key] ?? 50}%` }"
              :aria-label="t(metric.key)"
              :aria-valuetext="String(draft[metric.key] ?? '—')"
              @input="setScore(metric.key, $event)"
              @pointerup="setScore(metric.key, $event)"
            />
            <small>
              <span>{{ t(metric.low) }}</span>
              <span>{{ t(metric.high) }}</span>
            </small>
          </label>
          <button
            type="submit"
            class="primary-button"
            :disabled="!complete || busy"
          >
            {{ t(detail.myRating ? "changeRating" : "submitRating") }}
          </button>
        </form>
      </aside>
    </div>
  </div>
</template>

<style scoped src="../../agent-team-marketplace/team-plaza.css"></style>
<style scoped>
.back {
  border: 0;
  padding: 4px 0;
  color: var(--text-secondary);
  background: transparent;
  cursor: pointer;
}
.back:hover {
  color: var(--text-primary);
}
.reader {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 290px;
  gap: 36px;
  align-items: start;
  margin-top: 10px;
}
h2 {
  margin: 10px 0 6px;
  font-size: 23px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.reader-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  color: var(--text-tertiary);
  font-size: 12px;
}
.badge.model {
  border: 1px solid var(--theme-line);
  color: var(--text-primary);
  background: transparent;
  white-space: normal;
}
.reader-actions {
  display: flex;
  gap: 8px;
  margin: 16px 0 22px;
}
.reader-note {
  margin: 0 0 18px;
  padding-left: 12px;
  border-left: 2px solid var(--theme-line);
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.reader-body {
  max-width: 680px;
  font-size: 16px;
  line-height: 1.95;
  overflow-wrap: anywhere;
}
.reader-body p {
  margin: 0 0 1em;
  text-indent: 2em;
}
.rating {
  position: sticky;
  top: 0;
  display: grid;
  gap: 16px;
  padding: 18px;
  border: 1px solid var(--theme-line);
  border-radius: 12px;
  background: var(--surface-raised);
}
.rating h3 {
  display: flex;
  justify-content: space-between;
  margin: 0;
  font-size: 14px;
}
.rating small {
  color: var(--text-tertiary);
  font-weight: 400;
}
.rating b {
  font-variant-numeric: tabular-nums;
}
.rating form {
  display: grid;
  gap: 16px;
  padding-top: 16px;
  border-top: 1px solid var(--theme-line-soft);
}
.score {
  display: grid;
  gap: 6px;
  font-size: 13px;
}
.score > div,
.rating label > span,
.rating label > small {
  display: flex;
  justify-content: space-between;
}
.score em {
  margin-left: 2px;
  color: var(--text-tertiary);
  font-size: 11px;
  font-style: normal;
}
.track {
  display: block;
  height: 5px;
  overflow: hidden;
  border-radius: 5px;
  background: var(--surface-selected);
}
.track i {
  display: block;
  height: 100%;
  border-radius: 5px;
  background: var(--text-secondary);
}
.rating label {
  gap: 3px;
  color: var(--text-primary);
  font-size: 13px;
}
.rating label > small {
  font-size: 11px;
}
input[type="range"] {
  height: 6px;
  margin: 8px 0;
  padding: 0;
  border: 0;
  border-radius: 6px;
  appearance: none;
  background: linear-gradient(
    to right,
    var(--accent) var(--value),
    var(--surface-selected) var(--value)
  );
  cursor: pointer;
}
input[type="range"]::-webkit-slider-thumb {
  width: 16px;
  height: 16px;
  border: 2px solid var(--surface-raised);
  border-radius: 50%;
  appearance: none;
  background: var(--accent);
  box-shadow: 0 1px 4px rgb(0 0 0 / 30%);
}
input[type="range"].unset {
  background: var(--surface-selected);
}
input[type="range"].unset::-webkit-slider-thumb {
  background: var(--text-tertiary);
}
@media (max-width: 1100px) {
  .reader {
    grid-template-columns: minmax(0, 1fr) 250px;
    gap: 22px;
  }
}
@media (max-width: 820px) {
  .reader {
    grid-template-columns: minmax(0, 1fr);
  }
  .rating {
    position: static;
  }
}
</style>
