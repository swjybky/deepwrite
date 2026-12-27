<script setup lang="ts" generic="T extends string">
import { computed } from "vue";
import { createScopedTranslator } from "../i18n";
import AppIcon from "./AppIcon.vue";

type Service = {
  id: T;
  name: string;
  detail: string;
  hasApiKey?: boolean | undefined;
};
const props = defineProps<{
  kind: "asr" | "tts" | "image";
  services: Service[];
  activeId: T | null;
  editor: { id?: string | undefined } | null;
  canAdd: boolean;
  disabled: boolean;
  saving: boolean;
}>();
const emit = defineEmits<{
  add: [];
  edit: [id: T];
  select: [id: T];
  remove: [id: T];
  save: [];
  cancel: [];
}>();
const t = createScopedTranslator("components.settingsPage.services");
const modelT = createScopedTranslator("components.modelSettingsFeature");
const icons = { asr: "mic", tts: "volume", image: "image" } as const;
const locked = computed(() => props.disabled || !!props.editor);
const rows = computed(() => {
  const list: (Service | null)[] = [...props.services];
  if (props.editor) {
    const index = props.services.findIndex(({ id }) => id === props.editor?.id);
    list.splice(index < 0 ? list.length : index + 1, 0, null);
  }
  return list;
});
</script>

<template>
  <section
    class="workspace-settings-panel is-model-config is-embedded service-panel"
  >
    <div class="dialog-content model-config-content">
      <div class="model-config-scroll-area">
        <div class="model-list-toolbar">
          <span class="model-list-summary">{{
            t("count", { count: services.length })
          }}</span>
          <button
            class="model-list-add"
            type="button"
            :disabled="locked || !canAdd"
            @click="emit('add')"
          >
            <AppIcon name="plus" :size="14" />{{ t(kind) }}
          </button>
        </div>
        <div class="model-provider-content service-list">
          <div v-if="!rows.length" class="model-empty-state">
            <strong>{{ t("empty") }}</strong>
          </div>
          <template v-for="service in rows" :key="service?.id ?? 'editor'">
            <article
              v-if="service"
              class="model-card model-config-card service-row"
              :aria-label="service.name"
            >
              <span class="model-provider-icon"
                ><AppIcon :name="icons[kind]" :size="16"
              /></span>
              <div class="model-config-details">
                <strong>{{ service.name }}</strong>
                <small
                  >{{ service.detail
                  }}<template v-if="service.hasApiKey !== undefined">
                    ·
                    {{
                      modelT(
                        service.hasApiKey ? "keyConfigured" : "noKeyConfigured"
                      )
                    }}</template
                  ></small
                >
              </div>
              <div class="model-card-actions">
                <button
                  v-if="activeId === service.id"
                  type="button"
                  class="is-active"
                  disabled
                >
                  {{ t("active") }}
                </button>
                <button
                  v-else-if="service.id !== 'official-site'"
                  type="button"
                  :disabled="locked || service.hasApiKey === false"
                  @click="emit('select', service.id)"
                >
                  {{ t("select") }}
                </button>
                <button
                  v-if="service.id === 'official-site'"
                  type="button"
                  :disabled="locked"
                  @click="emit('select', service.id)"
                >
                  {{ t("price") }}
                </button>
                <button
                  v-else-if="service.id !== 'local-kokoro'"
                  type="button"
                  :disabled="locked"
                  @click="emit('edit', service.id)"
                >
                  {{ t("edit") }}
                </button>
                <button
                  v-if="kind === 'image'"
                  type="button"
                  class="is-danger"
                  :disabled="locked"
                  @click="emit('remove', service.id)"
                >
                  {{ t("delete") }}
                </button>
              </div>
            </article>
            <form v-else class="service-editor" @submit.prevent="emit('save')">
              <fieldset :disabled="disabled"><slot /></fieldset>
              <div class="service-editor-actions">
                <button
                  class="voice-button"
                  type="button"
                  :disabled="saving"
                  @click="emit('cancel')"
                >
                  {{ t("cancel") }}
                </button>
                <button
                  class="voice-button is-primary"
                  type="submit"
                  :disabled="disabled"
                >
                  {{ t(saving ? "saving" : "save") }}
                </button>
              </div>
            </form>
          </template>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped src="../styles/model-settings-feature.css"></style>
<style scoped src="./voice-settings.css"></style>
<style scoped>
.service-panel {
  margin-bottom: 28px;
}
.model-provider-content.service-list {
  margin: 0;
  padding: 0;
  border: 0;
}
.model-provider-content .model-config-card.service-row {
  grid-template-columns: 30px minmax(0, 1fr) auto;
  padding: 13px 8px;
}
.service-row .model-config-details > strong {
  font-size: 1rem;
  overflow-wrap: anywhere;
}
.model-card-actions button.is-active {
  opacity: 1;
}
.service-editor:not(:last-child) {
  border-bottom: 1px solid var(--theme-line-soft);
}
.service-editor fieldset {
  margin: 0;
  padding: 0;
  border: 0;
  min-width: 0;
}
.service-editor-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 8px;
}
@container (max-width: 32rem) {
  .model-provider-content .model-config-card.service-row {
    grid-template-columns: 30px minmax(0, 1fr);
  }
  .service-row .model-card-actions {
    grid-column: 2;
    justify-content: start;
  }
}
</style>
