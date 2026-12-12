<script setup lang="ts">
import {
  SHORT_AGENT_SUBAGENT_DESCRIPTION_MAX_LENGTH,
  SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH,
  dwPresetMemberSystemPrompt,
  updateDwPresetMember,
  type AntigravitySubagentModelTier,
  type DwPreset,
  type DwPresetMember,
  type ShortAgentSubagentDefinition,
  type ShortAgentSubagentModelMode,
  type SubagentDrawSettings
} from "@deepwrite/contracts/renderer";
import { computed, onMounted, ref } from "vue";
import { deepwriteApi } from "../api/deepwrite";
import { formatError } from "../i18n/errors";
import { openPresetInWorkbench } from "../stores/dwPresetWorkbenchTarget";
import { dwPresetMemberT } from "./dwPresetMemberLabels";
import { uiMessage } from "../ui-feedback";
import type { ModelSelectOption } from "../utils/modelSelectOptions";
import DwPresetSelectionFields from "./DwPresetSelectionFields.vue";
import type { PopupSelectOption } from "./PopupSelect.vue";
import SubagentDrawField from "./SubagentDrawField.vue";
import SubagentModelField from "./SubagentModelField.vue";
import {
  diffDwPresets,
  hasNewerDwPreset,
  type DwPresetDiff,
  type DwPresetDiffItem
} from "./dwPresetMember";
import type { SubagentModelConfig } from "./useSubagentModelConfig";

const t = dwPresetMemberT;

const name = defineModel<string>("name", { required: true });
const description = defineModel<string>("description", { required: true });
const systemPrompt = defineModel<string>("systemPrompt", { required: true });
const draw = defineModel<SubagentDrawSettings | undefined>("draw", {
  required: true
});
const dwPreset = defineModel<DwPresetMember>("dwPreset", { required: true });

const props = defineProps<{
  subagent: ShortAgentSubagentDefinition;
  disabled: boolean;
  readOnly?: boolean;
  modelOptions: readonly (ModelSelectOption | PopupSelectOption)[];
  thinkingOptions: readonly PopupSelectOption[];
  temperatureOptions: readonly PopupSelectOption[];
  modelConfig: SubagentModelConfig;
  antigravityEnabled?: boolean | undefined;
}>();

const emit = defineEmits<{
  setModelMode: [mode: ShortAgentSubagentModelMode];
  setBaseModelMode: [mode: ShortAgentSubagentModelMode];
  setModelId: [modelId: string];
  setThinkingLevel: [level: string];
  setTemperature: [temperature: number];
  setAntigravityTier: [tier: AntigravitySubagentModelTier | "inherit"];
  done: [];
}>();

const locked = computed(() => props.disabled || Boolean(props.readOnly));
const libraryVersion = ref<number>();
const diff = ref<DwPresetDiff | null>(null);
const busy = ref(false);

const defaultMode = computed({
  get: () => dwPreset.value.defaultMode,
  set: (value) => {
    dwPreset.value = { ...dwPreset.value, defaultMode: value };
  }
});
const enabledModes = computed({
  get: () => dwPreset.value.enabledModes,
  set: (value) => {
    const { enabledModes: _previous, ...rest } = dwPreset.value;
    dwPreset.value = value ? { ...rest, enabledModes: value } : rest;
  }
});
const overrides = computed({
  get: () => dwPreset.value.variantOverrides,
  set: (value) => {
    dwPreset.value = { ...dwPreset.value, variantOverrides: value };
  }
});
const newerAvailable = computed(() =>
  hasNewerDwPreset(dwPreset.value, libraryVersion.value)
);

const DIFF_LABELS = {
  group: {
    added: "diffGroupAdded",
    removed: "diffGroupRemoved",
    changed: "diffGroupChanged"
  },
  variant: {
    added: "diffVariantAdded",
    removed: "diffVariantRemoved",
    changed: "diffVariantChanged"
  },
  mode: {
    added: "diffModeAdded",
    removed: "diffModeRemoved",
    changed: "diffModeChanged"
  }
} as const;

function diffLabel(item: DwPresetDiffItem): string {
  return t(DIFF_LABELS[item.kind][item.change], { arg0: item.label });
}

async function fetchLatest(): Promise<DwPreset | null> {
  try {
    return (
      (await deepwriteApi()?.dwPreset.get({ id: dwPreset.value.preset.id })) ??
      null
    );
  } catch {
    uiMessage.warning(t("updateFailed"));
    return null;
  }
}

async function toggleDiff(): Promise<void> {
  if (diff.value) {
    diff.value = null;
    return;
  }
  busy.value = true;
  const latest = await fetchLatest();
  busy.value = false;
  if (latest) diff.value = diffDwPresets(dwPreset.value.preset, latest);
}

async function update(): Promise<void> {
  if (locked.value) return;
  busy.value = true;
  const latest = await fetchLatest();
  busy.value = false;
  if (!latest) return;
  const result = updateDwPresetMember(dwPreset.value, latest);
  dwPreset.value = result.member;
  systemPrompt.value = dwPresetMemberSystemPrompt(latest);
  libraryVersion.value = latest.version;
  diff.value = null;
  uiMessage.success(t("updated", { arg0: latest.version }));
  if (result.defaultModeReset) {
    const mode = latest.modes.find(
      ({ id }) => id === result.member.defaultMode
    );
    uiMessage.warning(t("defaultModeReset", { arg0: mode?.name ?? "" }));
  }
  if (result.droppedModes.length)
    uiMessage.warning(
      t("droppedModes", { arg0: result.droppedModes.join("、") })
    );
  if (result.droppedOverrides.length)
    uiMessage.warning(
      t("droppedOverrides", { arg0: result.droppedOverrides.join("、") })
    );
}

async function saveToLibrary(): Promise<void> {
  busy.value = true;
  try {
    const result = await deepwriteApi()?.dwPreset.importPreset({
      preset: dwPreset.value.preset
    });
    if (!result) return;
    uiMessage.success(
      t(result.renamed ? "savedToLibraryRenamed" : "savedToLibrary", {
        arg0: result.preset.name
      })
    );
  } catch (error: unknown) {
    uiMessage.error(formatError(error, t("saveToLibraryFailed")));
  } finally {
    busy.value = false;
  }
}

onMounted(async () => {
  try {
    const list = await deepwriteApi()?.dwPreset.list();
    libraryVersion.value = list?.presets.find(
      ({ id }) => id === dwPreset.value.preset.id
    )?.version;
  } catch {
    libraryVersion.value = undefined;
  }
});
</script>

<template>
  <div class="subagent-editor">
    <section class="editor-group">
      <label class="form-field">
        <span>{{ t("memberName") }}</span>
        <input
          v-model="name"
          type="text"
          :maxlength="SHORT_AGENT_SUBAGENT_NAME_MAX_LENGTH"
          :disabled="disabled"
          :readonly="Boolean(readOnly)"
        />
      </label>
      <label class="form-field">
        <span>{{ t("memberDescription") }}</span>
        <textarea
          v-model="description"
          :maxlength="SHORT_AGENT_SUBAGENT_DESCRIPTION_MAX_LENGTH"
          :disabled="disabled"
          :readonly="Boolean(readOnly)"
        />
      </label>
    </section>

    <section class="editor-group">
      <p class="preset-info">
        {{
          t("presetInfo", {
            arg0: dwPreset.preset.version,
            arg1: dwPreset.hash.slice(0, 8)
          })
        }}
      </p>
      <div v-if="newerAvailable" class="update-note" role="status">
        <span>{{
          t("newVersionAvailable", {
            arg0: libraryVersion ?? "",
            arg1: dwPreset.preset.version
          })
        }}</span>
        <div class="update-actions">
          <button type="button" :disabled="busy" @click="toggleDiff">
            {{ diff ? t("hideDiff") : t("viewDiff") }}
          </button>
          <button type="button" :disabled="busy || locked" @click="update">
            {{ t("update") }}
          </button>
        </div>
        <ul v-if="diff" class="diff-list">
          <li v-if="diff.personaChanged">{{ t("diffPersona") }}</li>
          <li v-for="item in diff.items" :key="`${item.kind}:${item.label}`">
            {{ diffLabel(item) }}
          </li>
          <li v-if="!diff.personaChanged && !diff.items.length">
            {{ t("diffNone") }}
          </li>
        </ul>
      </div>
      <DwPresetSelectionFields
        v-model:default-mode="defaultMode"
        v-model:enabled-modes="enabledModes"
        v-model:overrides="overrides"
        :preset="dwPreset.preset"
        :disabled="locked"
      />
    </section>

    <section class="editor-group">
      <SubagentModelField
        :name="`subagent-model-mode-${subagent.id}`"
        :model-mode="subagent.modelMode"
        :model-id="subagent.modelId"
        :thinking-level="subagent.thinkingLevel"
        :temperature="subagent.temperature"
        :model-overrides="subagent.modelOverrides"
        :antigravity-enabled="antigravityEnabled"
        :model-options="modelOptions"
        :thinking-options="thinkingOptions"
        :temperature-options="temperatureOptions"
        :disabled="locked"
        @set-mode="emit('setModelMode', $event)"
        @set-base-mode="emit('setBaseModelMode', $event)"
        @set-model-id="emit('setModelId', $event)"
        @set-thinking-level="emit('setThinkingLevel', $event)"
        @set-temperature="emit('setTemperature', $event)"
        @set-antigravity-tier="emit('setAntigravityTier', $event)"
      />
      <SubagentDrawField
        v-model="draw"
        :name="`subagent-draw-${subagent.id}`"
        agent-mode="pure-bare"
        :disabled="locked"
        :model-config="modelConfig"
      />
    </section>

    <footer class="editor-footer">
      <span
        >ID：<code>{{ subagent.id }}</code></span
      >
      <span class="footer-actions">
        <button
          type="button"
          @click="openPresetInWorkbench(dwPreset.preset.id)"
        >
          {{ t("openInWorkbench") }}
        </button>
        <button
          v-if="!readOnly"
          type="button"
          :disabled="disabled || busy"
          @click="saveToLibrary"
        >
          {{ t("saveToLibrary") }}
        </button>
        <button type="button" :disabled="disabled" @click="emit('done')">
          {{ readOnly ? t("collapse") : t("doneEditing") }}
        </button>
      </span>
    </footer>
  </div>
</template>

<style scoped>
.subagent-editor {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  border-top: 1px solid var(--theme-line-soft);
  background: var(--surface-muted);
}
.editor-group {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  padding: 16px;
}
.editor-group + .editor-group {
  border-top: 1px solid var(--theme-line-soft);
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
.preset-info {
  margin: 0;
  color: var(--text-tertiary);
  font-size: 0.785714rem;
}
.update-note {
  display: grid;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--warning) 30%, var(--theme-line));
  border-radius: 9px;
  background: color-mix(in srgb, var(--warning) 8%, var(--surface-main));
  color: var(--text-primary);
  font-size: 0.857143rem;
  line-height: 1.5;
}
.update-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.update-actions button,
.editor-footer button {
  flex: none;
  padding: 7px 12px;
  border: 1px solid var(--theme-line);
  border-radius: 9px;
  background: var(--surface-raised);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.821429rem;
  font-weight: 600;
  cursor: pointer;
}
.update-actions button:hover:not(:disabled),
.editor-footer button:hover:not(:disabled) {
  background: var(--surface-hover);
}
.update-actions button:disabled,
.editor-footer button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.diff-list {
  margin: 0;
  padding-left: 18px;
  color: var(--text-secondary);
}
.editor-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 16px;
  border-top: 1px solid var(--theme-line-soft);
  color: var(--text-tertiary);
  font-size: 0.75rem;
}
.footer-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
.editor-footer code {
  overflow-wrap: anywhere;
  color: var(--text-secondary);
}
</style>
