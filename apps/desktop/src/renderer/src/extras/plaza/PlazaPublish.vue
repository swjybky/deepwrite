<script setup lang="ts">
import { computed } from "vue";
import {
  PLAZA_EXPERIENCE_MAX_CHARACTERS,
  PLAZA_OVERVIEW_MAX_LENGTH,
  PLAZA_TITLE_MAX_LENGTH
} from "@deepwrite/contracts/renderer";
import PopupSelect from "../../components/PopupSelect.vue";
import { plazaT as t, sharedT } from "./plazaLabels";
import PlazaRecordList from "./records/PlazaRecordList.vue";
import { recordsT } from "./records/recordLabels";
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
  records,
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
/** An experience starts from a book, or from what is already published. */
const hasContent = computed(() => isExperience && workspaceType.value !== "");
const { records: allRecords, enabled: withRecords } = records;
const listKey = computed(() => `${editing.value?.id ?? ""}:${source.value}`);
const recordsMeta = computed(() =>
  withRecords.value
    ? recordsT("chosen", {
        selected: records.chosen.value.length,
        count: allRecords.value.length
      })
    : recordsT("available", { count: allRecords.value.length })
);
const count = computed(
  () =>
    `${characters.value.toLocaleString()} / ${PLAZA_EXPERIENCE_MAX_CHARACTERS.toLocaleString()}`
);
</script>

<template>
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
    <label>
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
    <template v-if="hasContent">
      <label class="full-field">
        <span class="plaza-row">
          <span>{{ t("content") }}</span>
          <span
            :class="{ over: characters > PLAZA_EXPERIENCE_MAX_CHARACTERS }"
            >{{ count }}</span
          >
        </span>
        <textarea v-model="content" rows="14" :aria-label="t('content')" />
      </label>
      <div v-if="allRecords.length" class="full-field record-block">
        <label class="record-switch">
          <input
            type="checkbox"
            :checked="withRecords"
            @change="
              records.setEnabled(($event.target as HTMLInputElement).checked)
            "
          />
          {{ recordsT("publish") }}
          <small>{{ recordsMeta }}</small>
        </label>
        <PlazaRecordList
          v-if="withRecords"
          :key="listKey"
          :records="allRecords"
          :selected="records.selected"
          @toggle="records.toggle"
        />
      </div>
    </template>
    <p v-if="hasContent || !isExperience" class="full-field stable-help">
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
</template>

<style scoped src="../agent-team-marketplace/team-plaza.css"></style>
<style scoped src="../agent-team-marketplace/plaza-publish.css"></style>
<style scoped>
.record-block {
  display: grid;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--theme-line);
  border-radius: 10px;
  background: var(--surface-main);
}
.record-switch {
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--text-primary);
  font-size: 14px;
  cursor: pointer;
}
.record-switch input {
  flex: none;
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--accent);
}
.record-switch small {
  color: var(--text-tertiary);
  font-size: 12px;
}
.over {
  color: var(--danger);
}
</style>
