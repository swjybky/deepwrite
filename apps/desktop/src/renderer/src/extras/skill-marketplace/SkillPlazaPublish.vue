<script setup lang="ts">
import { computed } from "vue";
import {
  MARKETPLACE_CONTENT_MAX_CHARACTERS,
  type MarketplaceContentType
} from "@deepwrite/contracts/renderer";
import PopupSelect from "../../components/PopupSelect.vue";
import {
  contentTypeLabel,
  skillKindLabel,
  skillPlazaT as t
} from "./skillMarketplaceLabels";
import type { SkillPublishController } from "./useSkillPublish";

const props = defineProps<{ form: SkillPublishController }>();
const {
  type,
  sourceId,
  title,
  overview,
  stageId,
  body,
  entries,
  groupLibraries,
  groupItems,
  editing,
  pending,
  sourceLoading,
  sourceOptions
} = props.form;

const typeOptions = computed(() =>
  (["skill", "library", "group"] as const).map((value) => ({
    value,
    label: contentTypeLabel(value)
  }))
);
const sourceLabel = computed(() =>
  type.value === "skill"
    ? t("localSkill")
    : type.value === "library"
      ? t("localSkillLibrary")
      : t("localSkillGroup")
);
</script>

<template>
  <form class="publish-form" @submit.prevent="form.submit()">
    <label>
      <span>{{ t("contentType") }}</span>
      <PopupSelect
        :model-value="type"
        :options="typeOptions"
        :accessible-label="t('publicationType')"
        :disabled="Boolean(editing)"
        @update:model-value="form.reset($event as MarketplaceContentType)"
      />
    </label>
    <label v-if="!editing">
      <span>{{ sourceLabel }}</span>
      <PopupSelect
        :model-value="sourceId"
        :options="sourceOptions"
        :accessible-label="sourceLabel"
        :placeholder="t('selectLocalContentThatIsNotBuiltIn')"
        @update:model-value="form.selectSource(String($event))"
      />
    </label>
    <label :class="{ 'full-field': !editing }">
      <span>{{ t("title") }}</span>
      <input v-model="title" maxlength="256" />
    </label>
    <label class="full-field">
      <span>{{ t("description") }}</span>
      <textarea
        v-model="overview"
        rows="3"
        :maxlength="MARKETPLACE_CONTENT_MAX_CHARACTERS"
      />
    </label>

    <label v-if="type === 'skill'" class="full-field">
      <span class="plaza-row">
        <span>{{ t("skillContent") }}</span>
        <span class="badge">{{ stageId }}</span>
      </span>
      <textarea
        v-model="body"
        rows="12"
        :aria-label="t('skillContent')"
        :maxlength="MARKETPLACE_CONTENT_MAX_CHARACTERS"
      />
    </label>

    <div v-else-if="type === 'library'" class="full-field entry-list">
      <span class="field-label">{{ t("skillEntriesLocalOrder") }}</span>
      <article v-for="(entry, index) in entries" :key="index">
        <strong>{{ index + 1 }}. {{ entry.title }}</strong>
        <textarea
          v-model="entry.content"
          rows="5"
          :aria-label="entry.title"
          :maxlength="MARKETPLACE_CONTENT_MAX_CHARACTERS"
        />
      </article>
    </div>

    <div v-else class="full-field entry-list">
      <span class="field-label">{{
        editing
          ? t("currentRemoteGroupMembers")
          : t("librariesInTheLocalGroupPublishedInCategoryOrder")
      }}</span>
      <p v-if="!editing && groupLibraries.length === 0" class="stable-help">
        {{ t("selectACompleteExistingSkillGroupUnderMySkill") }}
      </p>
      <ol v-if="groupLibraries.length" class="group-members">
        <li
          v-for="(library, index) in groupLibraries"
          :key="`${library.kind}:${library.title}`"
        >
          <span>{{ index + 1 }}. {{ library.title }}</span>
          <small>{{
            t("skillsMessage", {
              arg0: skillKindLabel(library.kind),
              arg2: library.entries.length
            })
          }}</small>
        </li>
      </ol>
      <ol v-else-if="groupItems.length" class="group-members">
        <li v-for="item in groupItems" :key="`${item.contentType}:${item.id}`">
          <span>{{ item.title }}</span>
          <small>{{ contentTypeLabel(item.contentType) }}</small>
        </li>
      </ol>
    </div>

    <div class="publish-actions full-field">
      <button
        class="primary-button"
        type="submit"
        :disabled="pending || sourceLoading"
      >
        {{
          pending
            ? t("submitting")
            : sourceLoading
              ? t("readingContent")
              : editing
                ? t("saveAndResubmitForReview")
                : t("submitForReview")
        }}
      </button>
    </div>
  </form>
</template>

<style scoped src="../agent-team-marketplace/team-plaza.css"></style>
<style scoped src="../agent-team-marketplace/plaza-publish.css"></style>
<style scoped>
.entry-list {
  display: grid;
  gap: 10px;
}
.entry-list article {
  display: grid;
  gap: 7px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 10px;
  padding: 12px;
  background: var(--surface-main);
}
.group-members {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.group-members li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-radius: 8px;
  padding: 8px 12px;
  background: var(--surface-muted);
}
.group-members small {
  color: var(--text-tertiary);
}
</style>
