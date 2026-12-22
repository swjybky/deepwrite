<script setup lang="ts">
import {
  RANK_BOARDS,
  type RankBoardId,
  type RankPlatformId
} from "@deepwrite/contracts";
import { computed, ref, watch } from "vue";
import { deepwriteApi } from "../../api/deepwrite";
import AgentTeamSegmented from "../../components/AgentTeamSegmented.vue";
import AppIcon from "../../components/AppIcon.vue";
import type { ChatAssistantSeed } from "../../features/chat-assistant/useChatAssistant";
import { createScopedTranslator } from "../../i18n";
import { formatError } from "../../i18n/errors";
import { uiMessage } from "../../ui-feedback";
import { uiStorage } from "../../utils/uiStorage";
import RankBookList from "./RankBookList.vue";
import RankCategoryList from "./RankCategoryList.vue";
import { formatDateTime, rankMarkdown } from "./rankFormat";
import { useRankPlatform } from "./useRankPlatform";

/** One control per group; the chosen options joined by `_` name the board. */
const CHOICES = {
  fanqie: [
    { label: "channel", options: ["female", "male"] },
    { label: "kind", options: ["new", "read"] }
  ],
  qidian: [{ label: "kind", options: ["monthly", "signed"] }]
} as const satisfies Record<
  RankPlatformId,
  readonly { label: string; options: readonly string[] }[]
>;

const props = defineProps<{
  platform: RankPlatformId;
  platformName: string;
}>();
const emit = defineEmits<{ askAssistant: [seed: ChatAssistantSeed] }>();
const t = createScopedTranslator("extras.rankRadar");

const storageKey = `deepwrite:rank-radar-board:${props.platform}:v1`;
const saved = uiStorage().getItem(storageKey)?.split("_") ?? [];
const groups = CHOICES[props.platform].map(({ label, options }) => ({
  label,
  options: options.map((value) => ({ value, label: t(value) }))
}));
const chosen = ref(
  groups.map(
    ({ options }, index) =>
      (options.find(({ value }) => value === saved[index]) ?? options[0]!).value
  )
);
const boardId = computed(() => chosen.value.join("_") as RankBoardId);
const boardName = computed(() => chosen.value.map((item) => t(item)).join(""));
const definition = computed(() => RANK_BOARDS[boardId.value]);

const radar = useRankPlatform({
  api: deepwriteApi()!.rankRadar,
  platform: props.platform,
  initialBoard: boardId.value,
  onError: (error) => uiMessage.error(formatError(error, t("loadFailed")))
});
const { view, status, categories, category, books, covers, expandedId, sort } =
  radar;
watch(boardId, (next) => {
  radar.board.value = next;
  uiStorage().setItem(storageKey, next);
});

const running = computed(() => status.value?.running ?? false);
const problem = computed(() => {
  const current = status.value;
  if (!current || current.running) return "";
  if (current.failed)
    return t("categoriesFailed", { count: String(current.failed) });
  if (!current.failure) return "";
  return t(current.failure === "network" ? "networkFailed" : "formatFailed", {
    platform: props.platformName
  });
});
const statusText = computed(() => {
  const current = status.value;
  if (current?.running)
    return current.total
      ? t("refreshingProgress", {
          done: String(current.done),
          total: String(current.total)
        })
      : t("refreshing");
  if (problem.value) return problem.value;
  if (view.value?.hasUnreadableTitles) return t("unreadableTitles");
  return view.value?.updatedAt ? formatDateTime(view.value.updatedAt) : "";
});

/** Repeats only the failed categories, or all when none was reached. */
function retry(): void {
  void radar.refresh(status.value?.failed ? "missing" : "all");
}

function ask(): void {
  const summary = category.value;
  if (!summary || !view.value) return;
  const heading = `${boardName.value}·${summary.categoryName}`;
  emit("askAssistant", {
    prompt: t("askPrompt", {
      platform: props.platformName,
      category: summary.categoryName
    }),
    attachment: {
      name: `${heading}.md`,
      content: rankMarkdown({
        heading: `${props.platformName}${heading}`,
        definition: definition.value,
        metric: t(definition.value.metric),
        updatedAt: view.value.updatedAt,
        baselineDays: view.value.baselineDays,
        summary,
        books: books.value.slice(0, definition.value.headSize)
      })
    }
  });
}
</script>

<template>
  <div class="rank-toolbar">
    <slot name="tabs" />
    <div class="rank-toolbar-controls">
      <AgentTeamSegmented
        v-for="(group, index) in groups"
        :key="group.label"
        v-model="chosen[index]!"
        :options="group.options"
        :name="`rank-${group.label}`"
        :label="t(group.label)"
        :disabled="false"
      />
      <span class="rank-status" role="status">
        {{ statusText }}
        <button v-if="problem" type="button" @click="retry">
          {{ t("retry") }}
        </button>
      </span>
      <button
        class="analysis-refresh-button"
        :class="{ 'is-spinning': running }"
        type="button"
        :disabled="running"
        :title="t('refresh')"
        :aria-label="t('refresh')"
        @click="radar.refresh('all')"
      >
        <AppIcon name="refresh" :size="16" />
      </button>
    </div>
  </div>
  <div v-if="view && category" class="rank-columns">
    <RankCategoryList
      v-model:sort="sort"
      :definition="definition"
      :categories="categories"
      :selected-id="category.categoryId"
      :baseline-days="view.baselineDays"
      @select="radar.selectCategory"
    />
    <RankBookList
      :key="`${radar.board.value}:${category.categoryId}`"
      :title="category.categoryName"
      :platform-name="platformName"
      :definition="definition"
      :books="books"
      :baseline-days="view.baselineDays"
      :expanded-id="expandedId"
      :covers="covers"
      @toggle="radar.toggleBook"
      @ask="ask"
    />
  </div>
  <section v-else-if="view" class="rank-card rank-empty">
    {{ running ? t("firstScan", { platform: platformName }) : t("noBoards") }}
  </section>
</template>
