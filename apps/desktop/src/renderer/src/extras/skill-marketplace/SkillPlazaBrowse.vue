<script setup lang="ts">
import { computed } from "vue";
import AppIcon from "../../components/AppIcon.vue";
import PopupSelect from "../../components/PopupSelect.vue";
import type { PopupSelectValue } from "../../types/popupSelect";
import PlazaPagination from "../plaza/shell/PlazaPagination.vue";
import {
  contentTypeLabel,
  SKILL_CONTENT_TYPES,
  SKILL_KINDS,
  skillKindLabel,
  skillPlazaT as t
} from "./skillMarketplaceLabels";
import type { SkillPlazaController } from "./useSkillPlaza";

const props = defineProps<{ plaza: SkillPlazaController }>();

const contentTypeOptions = computed(() => [
  { value: "", label: t("allContent") },
  ...SKILL_CONTENT_TYPES.map((value) => ({
    value,
    label: contentTypeLabel(value)
  }))
]);
const kindOptions = computed(() => [
  { value: "", label: t("allCategories") },
  ...SKILL_KINDS.map((value) => ({ value, label: skillKindLabel(value) }))
]);
const sortOptions = computed(() => [
  { value: "latest", label: t("newest") },
  { value: "popular", label: t("popular") },
  { value: "downloads", label: t("mostDownloaded") },
  { value: "likes", label: t("mostLiked") }
]);

function setFilter(
  key: keyof SkillPlazaController["filters"],
  value: PopupSelectValue
): void {
  Object.assign(props.plaza.filters, { [key]: value });
  void props.plaza.loadBrowse(1);
}
function setQuery(event: Event): void {
  Object.assign(props.plaza.filters, {
    query: (event.target as HTMLInputElement).value
  });
}
</script>

<template>
  <section>
    <form class="plaza-filters" @submit.prevent="plaza.loadBrowse(1)">
      <label class="search-field">
        <AppIcon name="search" :size="16" />
        <input
          :value="plaza.filters.query"
          :placeholder="t('searchNamesDescriptionsOrAuthors')"
          :aria-label="t('searchNamesDescriptionsOrAuthors')"
          maxlength="256"
          @input="setQuery"
        />
      </label>
      <PopupSelect
        :model-value="plaza.filters.contentType"
        :options="contentTypeOptions"
        :accessible-label="t('contentType')"
        variant="compact"
        @update:model-value="setFilter('contentType', $event)"
      />
      <PopupSelect
        v-if="plaza.filters.contentType === 'library'"
        :model-value="plaza.filters.kind"
        :options="kindOptions"
        :accessible-label="t('skillCategory')"
        variant="compact"
        @update:model-value="setFilter('kind', $event)"
      />
      <PopupSelect
        :model-value="plaza.filters.sort"
        :options="sortOptions"
        :accessible-label="t('sortBy')"
        variant="compact"
        @update:model-value="setFilter('sort', $event)"
      />
      <button
        class="primary-button compact"
        type="submit"
        :disabled="plaza.browse.loading"
      >
        {{ t("search") }}
      </button>
    </form>

    <div v-if="plaza.browse.items.length === 0" class="plaza-empty">
      <span>{{
        plaza.browse.loading ? t("loadingSkills") : t("noMatchingContent")
      }}</span>
    </div>
    <div v-else class="team-grid">
      <article
        v-for="item in plaza.browse.items"
        :key="`${item.contentType}:${item.id}`"
        class="team-card"
        :aria-label="item.title"
      >
        <div class="plaza-row card-tags">
          <span class="badge accent">{{
            contentTypeLabel(item.contentType)
          }}</span>
          <span
            v-if="item.contentType === 'library' && item.kind"
            class="badge"
            >{{ skillKindLabel(item.kind) }}</span
          >
        </div>
        <button
          class="card-title"
          type="button"
          @click="plaza.openDetail(item)"
        >
          {{ item.title }}
        </button>
        <p>{{ item.overview || t("theAuthorHasNotProvidedADescription") }}</p>
        <div class="plaza-row card-meta">
          <span>{{ item.ownerName || item.ownerUsername }}</span>
          <span>v{{ item.version }}</span>
        </div>
        <div class="plaza-row card-actions">
          <button
            type="button"
            class="text-button"
            :aria-pressed="item.likedByMe"
            :aria-label="t('like')"
            @click="plaza.toggleLike(item)"
          >
            <span :class="{ liked: item.likedByMe }">♥</span>
            {{ item.likeCount }}
          </button>
          <span>{{ t("downloadsMessage", { arg0: item.downloadCount }) }}</span>
          <button
            type="button"
            class="secondary-button compact details-button"
            @click="plaza.openDetail(item)"
          >
            {{ t("details") }}
          </button>
          <button
            type="button"
            class="primary-button compact"
            :disabled="plaza.installPending.value || plaza.isInstalled(item)"
            @click="plaza.prepareInstall(item)"
          >
            {{ plaza.isInstalled(item) ? t("installed") : t("install") }}
          </button>
        </div>
      </article>
    </div>
    <PlazaPagination
      :page="plaza.browse.page"
      :total-pages="plaza.browse.totalPages"
      :total="plaza.browse.total"
      :loading="plaza.browse.loading"
      @change="plaza.loadBrowse"
    />
  </section>
</template>

<style scoped src="../agent-team-marketplace/team-plaza.css"></style>
<style scoped src="../agent-team-marketplace/plaza-browse.css"></style>
