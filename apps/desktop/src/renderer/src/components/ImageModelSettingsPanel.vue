<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import ImageModelProfileFields from "./ImageModelProfileFields.vue";
import ImageModelUsagePanel from "./ImageModelUsagePanel.vue";
import ModelServiceList from "./ModelServiceList.vue";
import { useImageModelSettings } from "../composables/useImageModelSettings";
import { createScopedTranslator } from "../i18n";

const t = createScopedTranslator("components.imageModelSettings");
const props = defineProps<{ runtimeAvailable: boolean }>();
const c = useImageModelSettings();
const {
  draft,
  current,
  settings,
  loading,
  saving,
  loaded,
  testRequestId,
  preview,
  usage
} = c;
const prompt = ref("");
const disabled = computed(
  () => !props.runtimeAvailable || saving.value || !!testRequestId.value
);
const services = computed(() =>
  settings.value.profiles.map(({ id, name, model, hasApiKey }) => ({
    id,
    name,
    detail: model,
    hasApiKey
  }))
);
onMounted(() => {
  void c.load();
  void c.refreshUsage();
});
</script>

<template>
  <section>
    <ModelServiceList
      v-if="loaded"
      kind="image"
      :services="services"
      :active-id="settings.activeProfileId"
      :editor="draft"
      :can-add="services.length < 12"
      :disabled="disabled"
      :saving="saving"
      @select="c.select"
      @add="c.edit(true)"
      @edit="c.edit(false, $event)"
      @remove="c.remove"
      @cancel="draft = null"
      @save="c.save"
    >
      <ImageModelProfileFields :configuration="c" />
    </ModelServiceList>
    <button
      v-else
      class="voice-button"
      type="button"
      :disabled="loading || !runtimeAvailable"
      @click="c.load"
    >
      {{ t("reload") }}
    </button>
    <p class="service-privacy">{{ t("privacy") }}</p>
    <h2 class="settings-group-title">{{ t("testTitle") }}</h2>
    <div class="settings-card image-test">
      <label>
        <span>{{ t("prompt") }}</span>
        <textarea
          v-model="prompt"
          rows="3"
          maxlength="8000"
          :placeholder="t('promptPlaceholder')"
          :disabled="!!testRequestId"
        />
      </label>
      <button
        v-if="testRequestId"
        class="voice-button"
        type="button"
        @click="c.stop"
      >
        {{ t("stop") }}
      </button>
      <button
        v-else
        class="voice-button is-primary"
        type="button"
        :disabled="disabled || !current?.hasApiKey || !prompt.trim() || !!draft"
        @click="c.test(prompt)"
      >
        {{ t("test") }}
      </button>
      <img v-if="preview" :src="preview" :alt="t('testAlt')" />
    </div>
    <ImageModelUsagePanel
      :records="usage"
      :profiles="settings.profiles"
      @refresh="c.refreshUsage"
    />
  </section>
</template>
<style scoped src="./settings-page.css"></style>
<style scoped src="./voice-settings.css"></style>
<style scoped src="./image-model-settings.css"></style>
