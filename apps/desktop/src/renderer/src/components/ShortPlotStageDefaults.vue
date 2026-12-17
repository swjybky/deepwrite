<script setup lang="ts">
import { SHORT_DEFAULT_PLOT_STAGE_IDS } from "@deepwrite/contracts/renderer";
import type {
  CreativePlotStage,
  ShortWorkspaceAgentSettings
} from "@deepwrite/contracts";
import { plotStageLabel } from "../i18n/plotStageLabels";
import { onMounted, ref, shallowRef } from "vue";
import { useWorkspaceAgentEditor } from "../composables/useWorkspaceAgentEditor";
import { createScopedTranslator } from "../i18n";
import { formatError } from "../i18n/errors";
import { uiMessage } from "../ui-feedback";
import { resolveShortPlotStages } from "../utils/shortBookDefaultPlotStages";

const t = createScopedTranslator("components.createBookDialog");
const props = defineProps<{ stages: readonly CreativePlotStage[] }>();
const emit = defineEmits<{ close: [] }>();
const editor = useWorkspaceAgentEditor();
const settings = shallowRef<ShortWorkspaceAgentSettings>();
const selected = ref<string[]>([]);
const errorMessage = ref("");
const saving = ref(false);
const closeButton = ref<HTMLButtonElement>();

async function load() {
  errorMessage.value = "";
  try {
    const loaded = await editor.load("short");
    if (loaded?.workspaceType !== "short" || !props.stages.length)
      throw new Error(t("loadDefaultsFailed"));
    settings.value = loaded;
    selected.value = resolveShortPlotStages(
      props.stages,
      loaded.defaultPlotStageIds
    );
  } catch (error) {
    errorMessage.value = formatError(error, t("loadDefaultsFailed"));
  }
}

async function save() {
  if (!settings.value || !selected.value.length || saving.value) return;
  saving.value = true;
  try {
    const saved = await editor.saveStageDefaults(
      settings.value,
      resolveShortPlotStages(props.stages, selected.value)
    );
    if (!saved) throw new Error(t("saveDefaultsFailed"));
    uiMessage.success(t("defaultsSaved"));
    emit("close");
  } catch (error) {
    uiMessage.error(formatError(error, t("saveDefaultsFailed")));
  } finally {
    saving.value = false;
  }
}

onMounted(() => {
  closeButton.value?.focus();
  void load();
});
</script>

<template>
  <div
    class="dialog-backdrop"
    @mousedown.self="!saving && emit('close')"
    @keydown.esc.stop="!saving && emit('close')"
  >
    <section
      class="workspace-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="short-default-stages-title"
    >
      <header>
        <h2 id="short-default-stages-title">{{ t("plotDefaults") }}</h2>
        <button
          ref="closeButton"
          type="button"
          class="dialog-close"
          :aria-label="t('close')"
          :disabled="saving"
          @click="emit('close')"
        >
          ×
        </button>
      </header>
      <div class="dialog-content">
        <div v-if="errorMessage" role="alert">
          <p>{{ errorMessage }}</p>
          <button class="dialog-secondary-button" type="button" @click="load">
            {{ t("reload") }}
          </button>
        </div>
        <p v-else-if="!settings" role="status">{{ t("loadingDefaults") }}</p>
        <template v-else>
          <p class="dialog-description">{{ t("defaultsHint") }}</p>
          <div class="stage-options">
            <label
              v-for="stage in stages"
              :key="stage.id"
              :title="stage.description"
            >
              <input
                type="checkbox"
                v-model="selected"
                :value="stage.id"
                :disabled="
                  saving ||
                  (selected.length === 1 && selected.includes(stage.id))
                "
              />
              {{ plotStageLabel(stage) }}
            </label>
          </div>
          <div class="dialog-actions">
            <button
              type="button"
              class="dialog-secondary-button"
              :disabled="saving"
              @click="
                selected = resolveShortPlotStages(
                  stages,
                  SHORT_DEFAULT_PLOT_STAGE_IDS
                )
              "
            >
              {{ t("restore") }}
            </button>
            <button
              type="button"
              class="dialog-secondary-button"
              :disabled="saving"
              @click="emit('close')"
            >
              {{ t("cancel") }}
            </button>
            <button
              type="button"
              class="dialog-primary-button"
              :disabled="saving || !selected.length"
              @click="save"
            >
              {{ t("saveDefaults") }}
            </button>
          </div>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
.stage-options {
  display: grid;
  gap: 8px;
  grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
  margin-bottom: 22px;
}
.stage-options label {
  display: flex;
  align-items: center;
  gap: 8px;
  overflow-wrap: anywhere;
  padding: 10px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 8px;
  background: var(--surface-raised);
  cursor: pointer;
}
.stage-options input {
  accent-color: var(--accent);
}
.dialog-actions button:first-child {
  margin-right: auto;
}
</style>
