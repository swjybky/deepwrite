<script setup lang="ts">
import { computed, onMounted } from "vue";
import {
  PLAZA_CUSTOM_LEVEL_MAX_LENGTH,
  PLAZA_CUSTOM_MODEL_MAX_LENGTH,
  PLAZA_OVERVIEW_MAX_LENGTH,
  PLAZA_TITLE_MAX_LENGTH,
  PLAZA_WRITING_MAX_CHARACTERS,
  type PlazaMyPublication
} from "@deepwrite/contracts/renderer";
import { deepwriteApi } from "../../../api/deepwrite";
import PopupSelect from "../../../components/PopupSelect.vue";
import { sharedT } from "../plazaLabels";
import { CUSTOM_PROVIDER, useWritingPublish } from "./useWritingPublish";
import { levelLabel, writingT as t } from "./writingLabels";

const props = defineProps<{ editing?: Pick<PlazaMyPublication, "id"> }>();
const emit = defineEmits<{ published: []; cancel: [] }>();

const form = useWritingPublish({
  api: () => deepwriteApi()?.plaza,
  onPublished: () => emit("published"),
  onUnavailable: () => emit("cancel")
});
const { draft, locked, custom, models, levels, characters, loading, pending } =
  form;

const providerOptions = computed(() => [
  ...form.providers.value.map(({ id, name }) => ({ value: id, label: name })),
  { value: CUSTOM_PROVIDER, label: t("custom") }
]);
const modelOptions = computed(() =>
  models.value.map(({ id, name }) => ({ value: id, label: name }))
);
const levelOptions = computed(() =>
  [...new Set(["default", ...levels.value])].map((value) => ({
    value,
    label: levelLabel(value)
  }))
);
const count = computed(
  () =>
    `${characters.value.toLocaleString()} / ${PLAZA_WRITING_MAX_CHARACTERS.toLocaleString()}`
);
// The model list is read again every time the form opens.
onMounted(() => form.open(props.editing?.id));
</script>

<template>
  <div v-if="loading && editing" class="plaza-empty">
    <span>{{ t("loading") }}</span>
  </div>
  <form v-else class="publish-form" @submit.prevent="form.submit()">
    <label class="full-field">
      <span>{{ t("title") }}</span>
      <input v-model="draft.title" :maxlength="PLAZA_TITLE_MAX_LENGTH" />
    </label>
    <template v-if="!locked">
      <div class="full-field model-row">
        <label>
          <span>{{ t("provider") }}</span>
          <PopupSelect
            :model-value="draft.provider"
            :options="providerOptions"
            :accessible-label="t('provider')"
            :placeholder="t(loading ? 'loading' : 'choose')"
            :disabled="loading"
            size="large"
            @update:model-value="form.setProvider(String($event))"
          />
        </label>
        <template v-if="custom">
          <label>
            <span>{{ t("modelName") }}</span>
            <input
              v-model="draft.customModel"
              :maxlength="PLAZA_CUSTOM_MODEL_MAX_LENGTH"
            />
          </label>
          <label>
            <span>{{ t("optionalLevel") }}</span>
            <input
              v-model="draft.level"
              :maxlength="PLAZA_CUSTOM_LEVEL_MAX_LENGTH"
            />
          </label>
        </template>
        <template v-else>
          <label>
            <span>{{ t("model") }}</span>
            <PopupSelect
              :model-value="draft.modelId"
              :options="modelOptions"
              :accessible-label="t('model')"
              :placeholder="t('choose')"
              :disabled="modelOptions.length === 0"
              size="large"
              @update:model-value="form.setModel(String($event))"
            />
          </label>
          <label v-if="levels.length">
            <span>{{ t("level") }}</span>
            <PopupSelect
              :model-value="draft.level"
              :options="levelOptions"
              :accessible-label="t('level')"
              :placeholder="t('choose')"
              size="large"
              @update:model-value="draft.level = String($event)"
            />
          </label>
        </template>
      </div>
      <label class="full-field">
        <span class="plaza-row">
          <span>{{ t("body") }}</span>
          <span :class="{ over: characters > PLAZA_WRITING_MAX_CHARACTERS }">{{
            count
          }}</span>
        </span>
        <textarea v-model="draft.body" rows="13" :aria-label="t('body')" />
      </label>
    </template>
    <label class="full-field">
      <span>{{ t("note") }}</span>
      <textarea
        v-model="draft.overview"
        rows="2"
        :maxlength="PLAZA_OVERVIEW_MAX_LENGTH"
      />
    </label>
    <p class="full-field stable-help">
      {{ t(locked ? "lockedNotice" : "notice") }}
    </p>
    <div class="full-field publish-actions">
      <button
        class="primary-button"
        type="submit"
        :disabled="pending || loading"
      >
        {{ sharedT(pending ? "submitting" : "submitPublish") }}
      </button>
    </div>
  </form>
</template>

<style scoped src="../../agent-team-marketplace/team-plaza.css"></style>
<style scoped src="../../agent-team-marketplace/plaza-publish.css"></style>
<style scoped>
.model-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}
.over {
  color: var(--danger);
}
@media (max-width: 820px) {
  .model-row {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
