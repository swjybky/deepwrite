<script setup lang="ts">
import { computed } from "vue";
import {
  PLAZA_EXPERIENCE_MAX_CHARACTERS,
  PLAZA_OVERVIEW_MAX_LENGTH,
  PLAZA_TITLE_MAX_LENGTH,
  type PlazaWorkspaceType
} from "@deepwrite/contracts/renderer";
import PopupSelect from "../../components/PopupSelect.vue";
import { plazaT as t, plazaTypeOptions, sharedT } from "./plazaLabels";
import type { PlazaPublishController } from "./usePlazaPublish";

const props = defineProps<{ form: PlazaPublishController }>();
const isExperience = props.form.contentType === "experience";
const {
  editing,
  source,
  title,
  overview,
  workspaceType,
  content,
  characters,
  pending,
  loaded,
  sourceOptions
} = props.form;

const sourceLabel = computed(() =>
  t(isExperience ? "sourceBook" : "localPreset")
);
const sourcePlaceholder = computed(() =>
  !loaded.value
    ? t("loadingItems")
    : sourceOptions.value.length === 0
      ? t(isExperience ? "noExperienceBooks" : "noPresets")
      : t(isExperience ? "selectBook" : "selectPreset")
);
const count = computed(
  () =>
    `${characters.value.toLocaleString()} / ${PLAZA_EXPERIENCE_MAX_CHARACTERS.toLocaleString()}`
);
</script>

<template>
  <section>
    <div class="plaza-heading">
      <h2>
        {{
          editing
            ? t("editTitle", { title: editing.title })
            : t(isExperience ? "publishExperience" : "publishPreset")
        }}
      </h2>
      <button
        v-if="editing"
        class="secondary-button"
        type="button"
        :disabled="pending"
        @click="form.reset()"
      >
        {{ sharedT("cancelEdit") }}
      </button>
    </div>

    <form class="publish-form" @submit.prevent="form.submit()">
      <label>
        <span>{{ sourceLabel }}</span>
        <PopupSelect
          :model-value="source"
          :options="sourceOptions"
          :accessible-label="sourceLabel"
          :placeholder="sourcePlaceholder"
          :disabled="sourceOptions.length === 0"
          @update:model-value="form.selectSource(String($event))"
        />
      </label>
      <label v-if="isExperience">
        <span>{{ t("workspaceType") }}</span>
        <PopupSelect
          :model-value="workspaceType"
          :options="plazaTypeOptions()"
          :accessible-label="t('workspaceType')"
          :placeholder="t('selectTypeFirst')"
          @update:model-value="workspaceType = $event as PlazaWorkspaceType"
        />
      </label>
      <label :class="{ 'full-field': isExperience }">
        <span>{{ t("name") }}</span>
        <input v-model="title" :maxlength="PLAZA_TITLE_MAX_LENGTH" />
      </label>
      <label class="full-field">
        <span>{{ t("overview") }}</span>
        <textarea
          v-model="overview"
          rows="3"
          :maxlength="PLAZA_OVERVIEW_MAX_LENGTH"
        />
      </label>
      <label v-if="isExperience" class="full-field">
        <span class="plaza-row">
          <span>{{ t("content") }}</span>
          <span
            :class="{ over: characters > PLAZA_EXPERIENCE_MAX_CHARACTERS }"
            >{{ count }}</span
          >
        </span>
        <textarea v-model="content" rows="14" :aria-label="t('content')" />
      </label>
      <p class="full-field stable-help">
        {{ t(isExperience ? "contentNotice" : "samplesNotice") }}
      </p>
      <div class="full-field publish-actions">
        <button class="primary-button" type="submit" :disabled="pending">
          {{
            pending
              ? sharedT("submitting")
              : sharedT(editing ? "submitUpdate" : "submitPublish")
          }}
        </button>
      </div>
    </form>
  </section>
</template>

<style scoped src="../agent-team-marketplace/team-plaza.css"></style>
<style scoped src="../agent-team-marketplace/plaza-publish.css"></style>
<style scoped>
.over {
  color: var(--danger);
}
</style>
