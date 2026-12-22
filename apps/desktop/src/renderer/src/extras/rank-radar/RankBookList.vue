<script setup lang="ts">
import type { RankBoardDefinition, RankBookRow } from "@deepwrite/contracts";
import AppIcon from "../../components/AppIcon.vue";
import { createScopedTranslator } from "../../i18n";
import {
  formatChange,
  formatCount,
  formatDay,
  scoreChange
} from "./rankFormat";

const props = defineProps<{
  title: string;
  platformName: string;
  definition: RankBoardDefinition;
  books: readonly RankBookRow[];
  baselineDays: number | null;
  expandedId: string;
  /** `data:` URLs by book id; null when the platform has no cover. */
  covers: Readonly<Record<string, string | null>>;
}>();
const emit = defineEmits<{ toggle: [bookId: string]; ask: [] }>();
const t = createScopedTranslator("extras.rankRadar");

/** A running month against a whole one is no trend: show last month's count. */
function comparison(book: RankBookRow): string {
  if (book.isNew) return t("newEntry");
  if (props.definition.compares === "week")
    return formatChange(scoreChange(book));
  return book.previousScore === null ? "—" : formatCount(book.previousScore);
}
</script>

<template>
  <section class="rank-card" :aria-label="t('books')">
    <div class="rank-title-bar">
      <h2>{{ title }}</h2>
      <button type="button" :disabled="!books.length" @click="emit('ask')">
        <AppIcon name="message" :size="15" />{{ t("askAssistant") }}
      </button>
    </div>
    <div class="rank-scroll transient-scrollbar">
      <div class="rank-head rank-books">
        <span /><span />
        <span>{{ t("bookTitle") }}</span>
        <span>{{ t(definition.metric) }}</span>
        <span>{{
          definition.compares === "month"
            ? t("lastMonth")
            : t("change", { days: String(baselineDays ?? 7) })
        }}</span>
        <span>{{ t("words") }}</span>
      </div>
      <template v-for="book in books" :key="book.bookId">
        <button
          class="rank-row rank-books"
          :class="{ 'is-selected': book.bookId === expandedId }"
          type="button"
          :aria-expanded="book.bookId === expandedId"
          @click="emit('toggle', book.bookId)"
        >
          <span class="rank-pos">{{ book.position }}</span>
          <span class="rank-delta" :class="{ 'is-up': book.positionDelta > 0 }"
            ><template v-if="book.positionDelta"
              >{{ book.positionDelta > 0 ? "▲" : "▼"
              }}{{ Math.abs(book.positionDelta) }}</template
            ></span
          >
          <span class="rank-book">
            <strong :title="book.title">{{
              book.title || t("unknownTitle")
            }}</strong>
            <small
              >{{ book.author
              }}<template v-if="book.finished">
                · {{ t("finished") }}</template
              ></small
            >
          </span>
          <span class="rank-num">{{ formatCount(book.score) }}</span>
          <span
            class="rank-num"
            :class="{
              'rank-soft':
                definition.compares === 'month' ||
                !((scoreChange(book) ?? 0) > 0)
            }"
            >{{ comparison(book) }}</span
          >
          <span class="rank-num rank-soft">{{ formatCount(book.words) }}</span>
        </button>
        <div v-if="book.bookId === expandedId" class="rank-detail">
          <div class="rank-cover">
            <img
              v-if="covers[book.bookId]"
              :src="covers[book.bookId]!"
              alt=""
            />
          </div>
          <div class="rank-detail-body">
            <p>{{ book.intro }}</p>
            <div class="rank-detail-foot">
              <span>{{
                book.updatedAt
                  ? t("updatedOn", { date: formatDay(book.updatedAt) })
                  : ""
              }}</span>
              <a :href="book.url" target="_blank" rel="noopener noreferrer">{{
                t("openBook", { platform: platformName })
              }}</a>
            </div>
          </div>
        </div>
      </template>
    </div>
  </section>
</template>
