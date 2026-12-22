<script setup lang="ts">
import {
  type RankBoardId,
  type RankBookRow,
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

/** The attachment covers the same books the category heat does. */
const ASSISTANT_BOOKS = 30;
const CHANNELS = ["female", "male"] as const;
const KINDS = ["new", "read"] as const;

const props = defineProps<{
  platform: RankPlatformId;
  platformName: string;
}>();
const emit = defineEmits<{ askAssistant: [seed: ChatAssistantSeed] }>();
const t = createScopedTranslator("extras.rankRadar");

const storageKey = `deepwrite:rank-radar-board:${props.platform}:v1`;
const saved = uiStorage().getItem(storageKey)?.split("_") ?? [];
const channel = ref<(typeof CHANNELS)[number]>(
  CHANNELS.find((item) => item === saved[0]) ?? "female"
);
const kind = ref<(typeof KINDS)[number]>(
  KINDS.find((item) => item === saved[1]) ?? "new"
);
const boardId = computed<RankBoardId>(() => `${channel.value}_${kind.value}`);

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

const channelOptions = computed(() =>
  CHANNELS.map((value) => ({ value, label: t(value) }))
);
const kindOptions = computed(() =>
  KINDS.map((value) => ({ value, label: t(value) }))
);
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
  const heading = `${t(channel.value)}${t(kind.value)}·${summary.categoryName}`;
  emit("askAssistant", {
    prompt: t("askPrompt", {
      platform: props.platformName,
      category: summary.categoryName
    }),
    attachment: {
      name: `${heading}.md`,
      content: rankMarkdown({
        heading: `${props.platformName}${heading}`,
        updatedAt: view.value.updatedAt,
        baselineDays: view.value.baselineDays,
        summary,
        books: (books.value as RankBookRow[]).slice(0, ASSISTANT_BOOKS)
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
        v-model="channel"
        :options="channelOptions"
        name="rank-channel"
        :label="t('channel')"
        :disabled="false"
      />
      <AgentTeamSegmented
        v-model="kind"
        :options="kindOptions"
        name="rank-kind"
        :label="t('kind')"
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
      :categories="categories"
      :selected-id="category.categoryId"
      :baseline-days="view.baselineDays"
      @select="radar.selectCategory"
    />
    <RankBookList
      :key="`${radar.board.value}:${category.categoryId}`"
      :title="category.categoryName"
      :platform-name="platformName"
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
