<script setup lang="ts">
import {
  SHORT_AGENT_SUBAGENT_DESCRIPTION_MAX_LENGTH,
  SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH,
  hasSubagentCustomModel,
  type DwPreset,
  type DwPresetSubagentInput,
  type DwPresetSummary
} from "@deepwrite/contracts/renderer";
import {
  computed,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  useId,
  watch
} from "vue";
import { deepwriteApi } from "../api/deepwrite";
import { dwPresetMemberT } from "./dwPresetMemberLabels";
import { formatError } from "../i18n/errors";
import { uiMessage } from "../ui-feedback";
import type { ModelSelectOption } from "../utils/modelSelectOptions";
import DwPresetSelectionFields from "./DwPresetSelectionFields.vue";
import PopupSelect, { type PopupSelectOption } from "./PopupSelect.vue";
import SubagentModelField from "./SubagentModelField.vue";
import { nextCopiedSubagentName } from "./agentTeamSettingsEditorHelpers";
import type { SubagentModelConfig } from "./useSubagentModelConfig";

const t = dwPresetMemberT;

const props = defineProps<{
  open: boolean;
  parentAgentLabel: string;
  existingSubagentNames: readonly string[];
  modelConfig: SubagentModelConfig;
  modelOptions: readonly (ModelSelectOption | PopupSelectOption)[];
  antigravityEnabled?: boolean | undefined;
}>();

const emit = defineEmits<{
  close: [];
  confirm: [input: Omit<DwPresetSubagentInput, "id">];
}>();

const titleId = useId();
const summaries = ref<DwPresetSummary[]>([]);
const selectedId = ref("");
const preset = ref<DwPreset | null>(null);
const importing = ref(false);
const name = ref("");
const description = ref("");
const defaultMode = ref("");
const enabledModes = ref<string[] | undefined>();
const overrides = ref<Record<string, string | null>>({});
const model = reactive<DwPresetSubagentInput["model"]>({
  modelMode: "inherit"
});

const presetOptions = computed(() =>
  summaries.value.map((summary) => ({
    value: summary.id,
    label:
      summary.modeCount > 1
        ? t("presetOptionMulti", {
            arg0: summary.name,
            arg1: summary.version,
            arg2: summary.modeCount
          })
        : t("presetOption", { arg0: summary.name, arg1: summary.version })
  }))
);

const nameTaken = computed(() => {
  const wanted = name.value.trim().toLocaleLowerCase();
  return props.existingSubagentNames.some(
    (existing) => existing.trim().toLocaleLowerCase() === wanted
  );
});

const problem = computed(() => {
  if (!preset.value) return t("selectPreset");
  if (!name.value.trim()) return t("nameRequired");
  if (nameTaken.value) return t("nameTaken");
  if (!description.value.trim()) return t("descriptionRequired");
  if (model.modelMode === "custom" && !hasSubagentCustomModel(model))
    return t("modelIncomplete");
  return null;
});

async function refreshList(): Promise<void> {
  try {
    summaries.value = (await deepwriteApi()?.dwPreset.list())?.presets ?? [];
  } catch (error) {
    uiMessage.error(formatError(error, t("loadFailed")));
  }
}

async function selectPreset(id: string): Promise<void> {
  selectedId.value = id;
  preset.value = null;
  if (!id) return;
  try {
    const loaded = await deepwriteApi()?.dwPreset.get({ id });
    if (!loaded || selectedId.value !== id) return;
    preset.value = loaded;
    const taken = props.existingSubagentNames;
    name.value = taken.some(
      (existing) =>
        existing.trim().toLocaleLowerCase() === loaded.name.toLocaleLowerCase()
    )
      ? nextCopiedSubagentName(
          loaded.name,
          taken,
          SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH
        )
      : loaded.name;
    description.value = (
      loaded.description.trim() ||
      t("defaultDescription", { arg0: loaded.name })
    ).slice(0, SHORT_AGENT_SUBAGENT_DESCRIPTION_MAX_LENGTH);
    defaultMode.value = loaded.modes[0]!.id;
    enabledModes.value = loaded.modes.map(({ id }) => id);
    overrides.value = {};
  } catch (error) {
    uiMessage.error(formatError(error, t("loadFailed")));
  }
}

async function importPreset(): Promise<void> {
  if (importing.value) return;
  importing.value = true;
  try {
    const result = await deepwriteApi()?.dwPreset.import();
    if (result?.status !== "imported") return;
    await refreshList();
    await selectPreset(result.preset.id);
    uiMessage.success(t("imported", { arg0: result.preset.name }));
  } catch (error) {
    uiMessage.error(formatError(error, t("importFailed")));
  } finally {
    importing.value = false;
  }
}

function confirm(): void {
  if (problem.value || !preset.value) {
    if (problem.value) uiMessage.warning(problem.value);
    return;
  }
  emit("confirm", {
    name: name.value,
    description: description.value,
    preset: preset.value,
    defaultMode: defaultMode.value,
    ...(enabledModes.value ? { enabledModes: [...enabledModes.value] } : {}),
    variantOverrides: { ...overrides.value },
    model: { ...model }
  });
}

function handleKeydown(event: KeyboardEvent): void {
  if (props.open && event.key === "Escape") emit("close");
}

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    selectedId.value = "";
    preset.value = null;
    name.value = "";
    description.value = "";
    overrides.value = {};
    for (const key of [
      "modelId",
      "thinkingLevel",
      "temperature",
      "modelOverrides"
    ] as const)
      delete model[key];
    model.modelMode = "inherit";
    void refreshList();
  }
);

onMounted(() => document.addEventListener("keydown", handleKeydown));
onBeforeUnmount(() => document.removeEventListener("keydown", handleKeydown));
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="dialog-backdrop" @mousedown.self="emit('close')">
      <section
        class="workspace-dialog add-dw-preset-dialog"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
      >
        <header>
          <div>
            <span class="dialog-eyebrow">{{ t("dialogEyebrow") }}</span>
            <h2 :id="titleId">{{ t("dialogTitle") }}</h2>
            <p class="dialog-lede">
              {{ t("dialogLede", { arg0: parentAgentLabel }) }}
            </p>
          </div>
          <button
            class="dialog-close"
            type="button"
            :aria-label="t('close')"
            @click="emit('close')"
          >
            ×
          </button>
        </header>

        <div class="dialog-content add-body">
          <section class="add-section">
            <h3 class="section-title">{{ t("source") }}</h3>
            <div class="source-row">
              <PopupSelect
                class="source-select"
                :model-value="selectedId"
                :options="presetOptions"
                :accessible-label="t('selectPreset')"
                :placeholder="t('selectPreset')"
                :disabled="importing || presetOptions.length === 0"
                :menu-z-index="1200"
                @update:model-value="selectPreset(String($event))"
              />
              <button
                type="button"
                class="dialog-secondary-button"
                :disabled="importing"
                @click="importPreset"
              >
                {{ importing ? t("importing") : t("importJson") }}
              </button>
            </div>
            <p v-if="!presetOptions.length" class="section-hint">
              {{ t("libraryEmpty") }}
            </p>
          </section>

          <template v-if="preset">
            <section class="add-section">
              <label class="form-field">
                <span>{{ t("memberName") }}</span>
                <input
                  v-model="name"
                  type="text"
                  :maxlength="SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH"
                />
              </label>
              <label class="form-field">
                <span>{{ t("memberDescription") }}</span>
                <textarea
                  v-model="description"
                  :maxlength="SHORT_AGENT_SUBAGENT_DESCRIPTION_MAX_LENGTH"
                />
              </label>
            </section>

            <section class="add-section">
              <DwPresetSelectionFields
                v-model:default-mode="defaultMode"
                v-model:enabled-modes="enabledModes"
                v-model:overrides="overrides"
                :preset="preset"
                :disabled="false"
              />
            </section>

            <section class="add-section">
              <SubagentModelField
                name="add-dw-preset-model"
                :model-mode="model.modelMode"
                :model-id="model.modelId"
                :thinking-level="model.thinkingLevel"
                :temperature="model.temperature"
                :model-overrides="model.modelOverrides"
                :antigravity-enabled="antigravityEnabled"
                :model-options="modelOptions"
                :thinking-options="modelConfig.thinkingOptionsFor(model)"
                :temperature-options="modelConfig.temperatureOptionsFor(model)"
                :disabled="false"
                @set-mode="modelConfig.setModelMode(model, $event)"
                @set-base-mode="modelConfig.setBaseSlotMode(model, $event)"
                @set-model-id="modelConfig.setModelId(model, $event)"
                @set-thinking-level="
                  modelConfig.setThinkingLevel(model, $event)
                "
                @set-temperature="modelConfig.setTemperature(model, $event)"
                @set-antigravity-tier="
                  modelConfig.setAntigravityTier(model, $event)
                "
              />
            </section>
          </template>
        </div>

        <footer class="dialog-actions">
          <button
            type="button"
            class="dialog-secondary-button"
            @click="emit('close')"
          >
            {{ t("cancel") }}
          </button>
          <button
            type="button"
            class="dialog-primary-button"
            :disabled="Boolean(problem)"
            @click="confirm"
          >
            {{ t("addToTeamDraft") }}
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.add-dw-preset-dialog {
  width: min(640px, calc(100vw - 48px));
  max-height: min(800px, calc(100vh - 60px));
}
.dialog-lede {
  margin: 6px 0 0;
  color: var(--text-secondary);
  font-size: 0.857143rem;
  line-height: 1.55;
}
.add-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  padding: 18px 22px;
}
.add-section {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 12px;
  background: var(--surface-muted);
}
.section-title {
  margin: 0;
  color: var(--text-primary);
  font-size: 0.928571rem;
  font-weight: 650;
}
.section-hint {
  margin: 0;
  color: var(--text-secondary);
  font-size: 0.821429rem;
  line-height: 1.55;
}
.source-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
}
.form-field {
  display: grid;
  gap: 6px;
}
.form-field > span {
  color: var(--text-secondary);
  font-size: 0.821429rem;
  font-weight: 620;
}
.form-field input,
.form-field textarea {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--theme-line);
  border-radius: 9px;
  outline: 0;
  background: var(--surface-main);
  color: var(--text-primary);
  font: inherit;
  line-height: 1.55;
  resize: vertical;
}
.form-field input {
  min-height: 38px;
  padding: 8px 10px;
}
.form-field textarea {
  min-height: 76px;
  padding: 9px 10px;
}
.form-field input:focus,
.form-field textarea:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.workspace-dialog > .dialog-actions {
  flex: none;
  margin: 0;
  padding: 14px 22px 18px;
  border-top: 1px solid var(--theme-line-soft);
}
</style>
