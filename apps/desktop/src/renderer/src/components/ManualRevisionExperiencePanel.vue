<script setup lang="ts">
import { ref } from "vue";
import { createScopedTranslator } from "../i18n";
import { uiMessage } from "../ui-feedback";
import { renderMarkdown } from "../utils/renderMarkdown";
import AppIcon from "./AppIcon.vue";
import "./manual-revisions.css";

defineProps<{ disabled: boolean }>();
const draft = defineModel<string>({ required: true });
const t = createScopedTranslator("components.manualRevisions");
const mode = ref<"edit" | "preview">("edit");

async function copy() {
  try {
    await navigator.clipboard.writeText(draft.value);
    uiMessage.success(t("copied"));
  } catch {
    uiMessage.error(t("copyFailed"));
  }
}
</script>
<template>
  <div class="experience-editor-shell">
    <div class="experience-editor-subbar">
      <div class="view-tabs">
        <button
          v-for="view in ['edit', 'preview'] as const"
          :key="view"
          type="button"
          :aria-pressed="mode === view"
          :class="{ 'is-active': mode === view }"
          @click="mode = view"
        >
          {{ t(view) }}
        </button>
      </div>
      <button
        type="button"
        class="inline-mini-btn"
        :disabled="!draft"
        @click="copy"
      >
        <AppIcon name="copy" :size="13" />{{ t("copy") }}
      </button>
    </div>
    <textarea
      v-if="mode === 'edit'"
      v-model="draft"
      class="experience-editor-textarea"
      :aria-label="t('experience')"
      :placeholder="t('emptyExperience')"
      :disabled="disabled"
      spellcheck="false"
    />
    <div
      v-else-if="draft"
      class="experience-editor-preview markdown-content"
      v-html="renderMarkdown(draft)"
    />
    <div v-else class="experience-editor-preview manual-muted">
      {{ t("emptyExperience") }}
    </div>
  </div>
</template>
