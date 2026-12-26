<script setup lang="ts">
import { computed } from "vue";
import type {
  PlazaSort,
  PlazaWorkspaceType
} from "@deepwrite/contracts/renderer";
import AppIcon from "../../components/AppIcon.vue";
import PopupSelect from "../../components/PopupSelect.vue";
import type { PopupSelectValue } from "../../types/popupSelect";
import TeamPlazaPagination from "../agent-team-marketplace/TeamPlazaPagination.vue";
import PlazaTags from "./PlazaTags.vue";
import { plazaT as t, plazaTypeOptions, sharedT } from "./plazaLabels";
import { PLAZA_PAGE_SIZE, type PlazaController } from "./usePlaza";

const props = defineProps<{ plaza: PlazaController }>();
const isExperience = props.plaza.contentType === "experience";
const searchLabel = computed(() =>
  t(isExperience ? "experienceSearch" : "presetSearch")
);
const typeOptions = computed(() => [
  { value: "", label: sharedT("allWorkspaceTypes") },
  ...plazaTypeOptions()
]);
const sortOptions = computed(() => [
  { value: "latest", label: sharedT("newest") },
  { value: "popular", label: sharedT("popular") },
  { value: "downloads", label: sharedT("mostDownloaded") },
  { value: "likes", label: sharedT("mostLiked") }
]);

function filter(change: Partial<PlazaController["filters"]>): void {
  Object.assign(props.plaza.filters, change);
  void props.plaza.loadBrowse(1);
}
const setType = (value: PopupSelectValue) =>
  filter({ workspaceType: value as PlazaWorkspaceType | "" });
const setSort = (value: PopupSelectValue) =>
  filter({ sort: value as PlazaSort });
function setQuery(event: Event): void {
  Object.assign(props.plaza.filters, {
    query: (event.target as HTMLInputElement).value
  });
}
</script>

<template>
  <section>
    <form
      class="plaza-filters"
      :class="{ 'without-type': !isExperience }"
      @submit.prevent="plaza.loadBrowse(1)"
    >
      <label class="search-field">
        <AppIcon name="search" :size="16" />
        <input
          :value="plaza.filters.query"
          :placeholder="searchLabel"
          :aria-label="searchLabel"
          maxlength="256"
          @input="setQuery"
        />
      </label>
      <PopupSelect
        v-if="isExperience"
        :model-value="plaza.filters.workspaceType"
        :options="typeOptions"
        :accessible-label="sharedT('workspaceTypeFilter')"
        variant="compact"
        @update:model-value="setType"
      />
      <PopupSelect
        :model-value="plaza.filters.sort"
        :options="sortOptions"
        :accessible-label="sharedT('sortFilter')"
        variant="compact"
        @update:model-value="setSort"
      />
      <button
        class="secondary-button compact"
        type="button"
        :disabled="plaza.browse.loading"
        @click="plaza.loadBrowse()"
      >
        {{ plaza.browse.loading ? sharedT("refreshing") : sharedT("refresh") }}
      </button>
      <button class="primary-button compact" type="submit">
        {{ sharedT("search") }}
      </button>
    </form>

    <div v-if="plaza.browse.items.length === 0" class="plaza-empty">
      <span>{{ plaza.browse.loading ? t("loadingItems") : t("noItems") }}</span>
    </div>
    <div v-else class="team-grid">
      <article
        v-for="item in plaza.browse.items"
        :key="item.id"
        class="team-card"
        :aria-label="item.title"
      >
        <PlazaTags :item="item" />
        <button
          class="card-title"
          type="button"
          @click="plaza.openDetail(item)"
        >
          {{ item.title }}
        </button>
        <p>{{ item.overview || t("noOverview") }}</p>
        <div class="plaza-row card-meta">
          <span>{{ item.ownerName }}</span>
          <span>v{{ item.version }}</span>
        </div>
        <div class="plaza-row card-actions">
          <button
            type="button"
            class="text-button"
            :aria-pressed="item.likedByMe"
            :aria-label="sharedT('like')"
            :disabled="plaza.busy.has(item.id)"
            @click="plaza.toggleLike(item)"
          >
            <span :class="{ liked: item.likedByMe }">♥</span>
            {{ item.likeCount }}
          </button>
          <span>{{ sharedT("downloads", { count: item.downloadCount }) }}</span>
          <button
            type="button"
            class="secondary-button compact details-button"
            :disabled="plaza.busy.has(item.id)"
            @click="plaza.openDetail(item)"
          >
            {{ sharedT("details") }}
          </button>
          <button
            type="button"
            class="primary-button compact"
            :disabled="plaza.useAction(item).disabled"
            @click="plaza.use(item)"
          >
            {{ plaza.useAction(item).label }}
          </button>
        </div>
      </article>
    </div>
    <TeamPlazaPagination
      :page="plaza.browse.page"
      :total-pages="plaza.browse.totalPages"
      :total="plaza.browse.total"
      :page-size="PLAZA_PAGE_SIZE"
      :loading="plaza.browse.loading"
      @change="plaza.loadBrowse"
    />
  </section>
</template>

<style scoped src="../agent-team-marketplace/team-plaza.css"></style>
<style scoped src="../agent-team-marketplace/plaza-browse.css"></style>
<style scoped>
@media (min-width: 1181px) {
  .plaza-filters.without-type {
    grid-template-columns: minmax(210px, 1fr) minmax(130px, auto) auto auto;
  }
}
</style>
