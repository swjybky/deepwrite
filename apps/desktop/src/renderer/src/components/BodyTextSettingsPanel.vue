<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { createId } from "@deepwrite/shared";
import { registerFeatureMessages } from "../i18n";
import bodyTextSettingsPanelZh from "../i18n/messages/components/bodyTextSettingsPanel/zh-CN";
import bodyTextSettingsPanelEn from "../i18n/messages/components/bodyTextSettingsPanel/en-US";
import type {
  BodyTextFormat,
  BodyTextFormats,
  BodyTextFormatChange,
  BodyTextKind,
  EditorToolbarAiActionMode,
  EditorToolbarAiPrompt,
  EditorToolbarButtonId,
  EditorToolbarSettings,
  TextViewMode
} from "@deepwrite/contracts";
import {
  EDITOR_TOOLBAR_AI_PROMPT_CONTENT_MAX_LENGTH,
  EDITOR_TOOLBAR_AI_PROMPT_MAX_ITEMS,
  EDITOR_TOOLBAR_AI_PROMPT_NAME_MAX_LENGTH,
  createDefaultEditorToolbarVisibility,
  isEditorToolbarButtonHideLocked,
  normalizeEditorToolbarVisibility,
  resolveEffectiveTextViewMode
} from "@deepwrite/contracts/renderer";
import type { IconName } from "../types/workspace";
import AgentTeamSwitch from "./AgentTeamSwitch.vue";
import AppIcon from "./AppIcon.vue";
import PopupSelect from "./PopupSelect.vue";

const t = registerFeatureMessages("components.bodyTextSettingsPanel", {
  "zh-CN": bodyTextSettingsPanelZh,
  "en-US": bodyTextSettingsPanelEn
});

const props = defineProps<{
  defaultTextViewMode: TextViewMode;
  bodyTextFormats: BodyTextFormats;
  editorToolbar: EditorToolbarSettings;
}>();
const emit = defineEmits<{
  updateDefaultTextViewMode: [mode: TextViewMode];
  updateBodyTextFormat: [change: BodyTextFormatChange];
  updateEditorToolbar: [settings: EditorToolbarSettings];
}>();

const effectiveDefaultTextViewMode = computed(() =>
  resolveEffectiveTextViewMode(
    props.defaultTextViewMode,
    props.editorToolbar.visibility
  )
);

const textViewModeOptions = computed(() => [
  {
    value: "edit",
    label: t("edit"),
    disabled: !props.editorToolbar.visibility.edit,
    ...(!props.editorToolbar.visibility.edit
      ? { title: t("defaultTextModeOptionHiddenHint") }
      : {})
  },
  {
    value: "preview",
    label: t("preview"),
    disabled: !props.editorToolbar.visibility.preview,
    ...(!props.editorToolbar.visibility.preview
      ? { title: t("defaultTextModeOptionHiddenHint") }
      : {})
  }
]);
const formatOptions: { value: BodyTextFormat; label: string }[] = [
  {
    value: "flush-compact",
    get label() {
      return t("noIndentOrBlankLinesBetweenParagraphs");
    }
  },
  {
    value: "flush-spaced",
    get label() {
      return t("noIndentOneBlankLineBetweenParagraphs");
    }
  },
  {
    value: "indent-compact",
    get label() {
      return t("twoCharacterIndentNoBlankLinesBetweenParagraphs");
    }
  },
  {
    value: "indent-spaced",
    get label() {
      return t("twoCharacterIndentOneBlankLineBetweenParagraphs");
    }
  }
];
const fields: { kind: BodyTextKind; label: string }[] = [
  {
    kind: "short",
    get label() {
      return t("shortStoryManuscriptFormatting");
    }
  },
  {
    kind: "script",
    get label() {
      return t("screenplayManuscriptFormatting");
    }
  },
  {
    kind: "long",
    get label() {
      return t("novelManuscriptFormatting");
    }
  }
];

interface ToolbarButtonDescriptor {
  id: EditorToolbarButtonId;
  icon: IconName;
  label: string;
  description: string;
}

const toolbarButtons: ToolbarButtonDescriptor[] = [
  {
    id: "edit",
    icon: "edit",
    get label() {
      return t("toolbarButtonEditName");
    },
    get description() {
      return t("toolbarButtonEditDescription");
    }
  },
  {
    id: "preview",
    icon: "book",
    get label() {
      return t("toolbarButtonPreviewName");
    },
    get description() {
      return t("toolbarButtonPreviewDescription");
    }
  },
  {
    id: "undo",
    icon: "undo",
    get label() {
      return t("toolbarButtonUndoName");
    },
    get description() {
      return t("toolbarButtonUndoDescription");
    }
  },
  {
    id: "redo",
    icon: "redo",
    get label() {
      return t("toolbarButtonRedoName");
    },
    get description() {
      return t("toolbarButtonRedoDescription");
    }
  },
  {
    id: "find",
    icon: "search",
    get label() {
      return t("toolbarButtonFindName");
    },
    get description() {
      return t("toolbarButtonFindDescription");
    }
  },
  {
    id: "replace",
    icon: "replace",
    get label() {
      return t("toolbarButtonReplaceName");
    },
    get description() {
      return t("toolbarButtonReplaceDescription");
    }
  },
  {
    id: "versions",
    icon: "history",
    get label() {
      return t("toolbarButtonVersionsName");
    },
    get description() {
      return t("toolbarButtonVersionsDescription");
    }
  },
  {
    id: "manualEdit",
    icon: "edit",
    get label() {
      return t("toolbarButtonManualEditName");
    },
    get description() {
      return t("toolbarButtonManualEditDescription");
    }
  },
  {
    id: "format",
    icon: "wand",
    get label() {
      return t("toolbarButtonFormatName");
    },
    get description() {
      return t("toolbarButtonFormatDescription");
    }
  },
  {
    id: "outline",
    icon: "outline",
    get label() {
      return t("toolbarButtonOutlineName");
    },
    get description() {
      return t("toolbarButtonOutlineDescription");
    }
  },
  {
    id: "aiQuickPrompts",
    icon: "sparkles",
    get label() {
      return t("toolbarButtonAiQuickPromptsName");
    },
    get description() {
      return t("toolbarButtonAiQuickPromptsDescription");
    }
  },
  {
    id: "float",
    icon: "float-window",
    get label() {
      return t("toolbarButtonFloatName");
    },
    get description() {
      return t("toolbarButtonFloatDescription");
    }
  },
  {
    id: "readAloud",
    icon: "volume",
    get label() {
      return t("toolbarButtonReadAloudName");
    },
    get description() {
      return t("toolbarButtonReadAloudDescription");
    }
  }
];

const aiPromptModes: {
  value: EditorToolbarAiActionMode;
  label: string;
  hint: string;
}[] = [
  {
    value: "send",
    get label() {
      return t("aiPromptModeSend");
    },
    get hint() {
      return t("aiPromptModeSendHint");
    }
  },
  {
    value: "fill",
    get label() {
      return t("aiPromptModeFill");
    },
    get hint() {
      return t("aiPromptModeFillHint");
    }
  }
];

const aiPrompts = computed(() => props.editorToolbar.aiPrompts);
const isAtPromptLimit = computed(
  () => aiPrompts.value.length >= EDITOR_TOOLBAR_AI_PROMPT_MAX_ITEMS
);

const formMode = ref<"create" | "edit" | null>(null);
const editingPromptId = ref<string | null>(null);
const draftName = ref("");
const draftMode = ref<EditorToolbarAiActionMode>("send");
const draftPrompt = ref("");
const formError = ref("");
const nameInput = ref<HTMLInputElement | null>(null);

function emitToolbarUpdate(next: EditorToolbarSettings): void {
  emit("updateEditorToolbar", next);
}

function isButtonHideLocked(id: EditorToolbarButtonId): boolean {
  return isEditorToolbarButtonHideLocked(props.editorToolbar.visibility, id);
}

function setButtonVisible(id: EditorToolbarButtonId, visible: boolean): void {
  if (!visible && isButtonHideLocked(id)) return;
  emitToolbarUpdate({
    visibility: normalizeEditorToolbarVisibility(
      {
        ...props.editorToolbar.visibility,
        [id]: visible
      },
      props.defaultTextViewMode
    ),
    aiPrompts: props.editorToolbar.aiPrompts
  });
}

function restoreDefaultVisibility(): void {
  emitToolbarUpdate({
    visibility: createDefaultEditorToolbarVisibility(),
    aiPrompts: props.editorToolbar.aiPrompts
  });
}

function focusNameInput(): void {
  void nextTick(() => {
    nameInput.value?.focus();
  });
}

function openCreateForm(): void {
  if (isAtPromptLimit.value) return;
  formMode.value = "create";
  editingPromptId.value = null;
  draftName.value = "";
  draftMode.value = "send";
  draftPrompt.value = "";
  formError.value = "";
  focusNameInput();
}

function openEditForm(item: EditorToolbarAiPrompt): void {
  formMode.value = "edit";
  editingPromptId.value = item.id;
  draftName.value = item.name;
  draftMode.value = item.mode;
  draftPrompt.value = item.prompt;
  formError.value = "";
  focusNameInput();
}

function closeForm(): void {
  formMode.value = null;
  editingPromptId.value = null;
  formError.value = "";
}

function createUniquePromptId(): string {
  const existing = new Set(aiPrompts.value.map(({ id }) => id));
  let id = createId("editor-ai-prompt");
  while (existing.has(id)) {
    id = createId("editor-ai-prompt");
  }
  return id;
}

function savePromptForm(): void {
  const trimmedName = draftName.value.trim();
  if (!trimmedName) {
    formError.value = t("aiPromptValidationNameRequired");
    nameInput.value?.focus();
    return;
  }
  const trimmedPrompt = draftPrompt.value.trim();
  if (!trimmedPrompt) {
    formError.value = t("aiPromptValidationContentRequired");
    return;
  }

  if (formMode.value === "edit" && editingPromptId.value) {
    const nextPrompts = aiPrompts.value.map((entry) =>
      entry.id === editingPromptId.value
        ? {
            id: entry.id,
            name: trimmedName,
            prompt: trimmedPrompt,
            mode: draftMode.value
          }
        : entry
    );
    emitToolbarUpdate({
      visibility: props.editorToolbar.visibility,
      aiPrompts: nextPrompts
    });
    closeForm();
    return;
  }

  if (isAtPromptLimit.value) return;
  const nextPrompt: EditorToolbarAiPrompt = {
    id: createUniquePromptId(),
    name: trimmedName,
    prompt: trimmedPrompt,
    mode: draftMode.value
  };
  emitToolbarUpdate({
    visibility: props.editorToolbar.visibility,
    aiPrompts: [...aiPrompts.value, nextPrompt]
  });
  closeForm();
}

function deletePrompt(id: string): void {
  if (editingPromptId.value === id) {
    closeForm();
  }
  emitToolbarUpdate({
    visibility: props.editorToolbar.visibility,
    aiPrompts: aiPrompts.value.filter((entry) => entry.id !== id)
  });
}

function modeLabel(mode: EditorToolbarAiActionMode): string {
  return mode === "fill" ? t("aiPromptModeFill") : t("aiPromptModeSend");
}
</script>

<template>
  <section class="settings-group">
    <h2 class="settings-group-title">
      {{ t("defaultDisplay") }}
    </h2>
    <div class="settings-card">
      <div class="settings-item body-text-setting">
        <span class="settings-item-text"
          ><strong>{{ t("defaultTextMode") }}</strong
          ><small>{{
            t("theInitialViewWhenOpeningTheAppOrSwitching")
          }}</small></span
        >
        <PopupSelect
          class="body-text-select"
          :model-value="effectiveDefaultTextViewMode"
          :options="textViewModeOptions"
          :accessible-label="t('selectDefaultTextMode')"
          align="end"
          :menu-min-width="240"
          @update:model-value="
            emit('updateDefaultTextViewMode', String($event) as TextViewMode)
          "
        />
      </div>
    </div>
  </section>

  <section class="settings-group body-text-format-group">
    <h2 class="settings-group-title">
      {{ t("formatManuscript") }}
    </h2>
    <p class="body-text-format-description">
      {{ t("appliedWhenYouChooseFormatManuscriptInTheToolbar") }}
    </p>
    <div class="settings-card">
      <div
        v-for="field in fields"
        :key="field.kind"
        class="settings-item body-text-setting"
      >
        <span class="settings-item-text"
          ><strong>{{ field.label }}</strong></span
        >
        <PopupSelect
          class="body-text-select"
          :model-value="bodyTextFormats[field.kind]"
          :options="formatOptions"
          :accessible-label="
            t('selectValue', {
              arg0: field.label
            })
          "
          align="end"
          :menu-min-width="240"
          @update:model-value="
            emit('updateBodyTextFormat', {
              kind: field.kind,
              format: String($event) as BodyTextFormat
            })
          "
        />
      </div>
    </div>
  </section>

  <section class="settings-group body-text-section-group">
    <div class="body-text-section-heading">
      <div>
        <h2 class="settings-group-title">
          {{ t("toolbarCustomization") }}
        </h2>
        <p class="body-text-section-description">
          {{ t("toolbarCustomizationDescription") }}
        </p>
      </div>
      <button
        type="button"
        class="dialog-secondary-button"
        @click="restoreDefaultVisibility"
      >
        {{ t("restoreToolbarDefaults") }}
      </button>
    </div>
    <div class="settings-card">
      <div
        v-for="button in toolbarButtons"
        :key="button.id"
        class="settings-item toolbar-button-row"
        :data-toolbar-button-id="button.id"
      >
        <span class="toolbar-button-icon">
          <AppIcon :name="button.icon" :size="16" />
        </span>
        <span class="settings-item-text">
          <strong>{{ button.label }}</strong>
          <small>{{ button.description }}</small>
        </span>
        <span
          class="toolbar-button-toggle"
          :title="
            isButtonHideLocked(button.id)
              ? t('toolbarModeKeepOneVisibleHint')
              : undefined
          "
        >
          <span
            v-if="isButtonHideLocked(button.id)"
            class="toolbar-button-lock-hint"
          >
            {{ t("toolbarModeKeepOneVisibleHint") }}
          </span>
          <AgentTeamSwitch
            :model-value="editorToolbar.visibility[button.id]"
            :disabled="isButtonHideLocked(button.id)"
            :label="t('showToolbarButton', { name: button.label })"
            @update:model-value="setButtonVisible(button.id, $event)"
          />
        </span>
      </div>
    </div>
  </section>

  <section class="settings-group body-text-section-group">
    <div class="body-text-section-heading">
      <div>
        <h2 class="settings-group-title">
          {{ t("aiQuickPromptsTitle") }}
        </h2>
        <p class="body-text-section-description">
          {{ t("aiQuickPromptsDescription") }}
        </p>
      </div>
      <button
        type="button"
        class="dialog-primary-button"
        :disabled="isAtPromptLimit"
        :title="
          isAtPromptLimit
            ? t('aiPromptLimitReached', {
                max: EDITOR_TOOLBAR_AI_PROMPT_MAX_ITEMS
              })
            : undefined
        "
        @click="openCreateForm"
      >
        <AppIcon name="plus" :size="14" />
        <span>{{ t("addAiPrompt") }}</span>
      </button>
    </div>

    <div
      v-if="formMode !== null"
      class="settings-card ai-prompt-form-card"
      data-testid="ai-prompt-form"
    >
      <form class="ai-prompt-form" @submit.prevent="savePromptForm">
        <div class="ai-prompt-form-header">
          <strong>
            {{
              formMode === "edit"
                ? t("aiPromptFormEditTitle")
                : t("aiPromptFormCreateTitle")
            }}
          </strong>
        </div>

        <label class="ai-prompt-field">
          <span class="ai-prompt-field-label">{{
            t("aiPromptNameLabel")
          }}</span>
          <input
            ref="nameInput"
            v-model="draftName"
            type="text"
            class="ai-prompt-input"
            :maxlength="EDITOR_TOOLBAR_AI_PROMPT_NAME_MAX_LENGTH"
            :placeholder="t('aiPromptNamePlaceholder')"
            @input="formError = ''"
          />
        </label>

        <div class="ai-prompt-field">
          <span class="ai-prompt-field-label">{{
            t("aiPromptModeLabel")
          }}</span>
          <div
            class="ai-prompt-mode-group"
            role="radiogroup"
            :aria-label="t('aiPromptModeLabel')"
          >
            <button
              v-for="option in aiPromptModes"
              :key="option.value"
              type="button"
              role="radio"
              class="ai-prompt-mode-option"
              :class="{ 'is-selected': draftMode === option.value }"
              :aria-checked="draftMode === option.value"
              @click="draftMode = option.value"
            >
              <strong>{{ option.label }}</strong>
              <small>{{ option.hint }}</small>
            </button>
          </div>
        </div>

        <label class="ai-prompt-field">
          <span class="ai-prompt-field-label">{{
            t("aiPromptContentLabel")
          }}</span>
          <textarea
            v-model="draftPrompt"
            class="ai-prompt-textarea"
            rows="4"
            :maxlength="EDITOR_TOOLBAR_AI_PROMPT_CONTENT_MAX_LENGTH"
            :placeholder="t('aiPromptContentPlaceholder')"
            @input="formError = ''"
          />
        </label>

        <p v-if="formError" class="ai-prompt-error" role="alert">
          {{ formError }}
        </p>

        <div class="ai-prompt-form-actions">
          <button
            type="button"
            class="dialog-secondary-button"
            @click="closeForm"
          >
            {{ t("cancel") }}
          </button>
          <button type="submit" class="dialog-primary-button">
            {{ t("save") }}
          </button>
        </div>
      </form>
    </div>

    <div class="settings-card">
      <template v-if="aiPrompts.length">
        <div
          v-for="item in aiPrompts"
          :key="item.id"
          class="settings-item ai-prompt-row"
          :data-ai-prompt-id="item.id"
        >
          <div class="ai-prompt-row-main">
            <div class="ai-prompt-row-title">
              <strong>{{ item.name }}</strong>
              <span class="ai-prompt-mode-badge" :class="`is-${item.mode}`">
                {{ modeLabel(item.mode) }}
              </span>
            </div>
            <p class="ai-prompt-row-preview">{{ item.prompt }}</p>
          </div>
          <div class="ai-prompt-row-actions">
            <button
              type="button"
              class="ai-prompt-action-button"
              :aria-label="t('editAiPromptNamed', { name: item.name })"
              @click="openEditForm(item)"
            >
              {{ t("editAiPrompt") }}
            </button>
            <button
              type="button"
              class="ai-prompt-action-button is-danger"
              :aria-label="t('deleteAiPromptNamed', { name: item.name })"
              @click="deletePrompt(item.id)"
            >
              {{ t("deleteAiPrompt") }}
            </button>
          </div>
        </div>
      </template>
      <p v-else class="settings-placeholder ai-prompt-empty">
        {{ t("aiPromptEmpty") }}
      </p>
    </div>
  </section>
</template>

<style scoped src="./settings-page.css"></style>
<style scoped>
.body-text-setting {
  flex-wrap: wrap;
  gap: 16px;
}
.body-text-setting .settings-item-text {
  min-width: min(240px, 100%);
}
.body-text-select {
  width: 260px;
  max-width: 100%;
  flex: 0 1 260px;
}
.body-text-format-group {
  margin-top: 8px;
}
.body-text-format-description {
  margin: -6px 0 14px;
  color: var(--text-secondary);
  font-size: 0.892857rem;
  line-height: 1.45;
}
.body-text-section-group {
  margin-top: 12px;
}
.body-text-section-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 14px;
  margin-bottom: 14px;
}
.body-text-section-heading > div {
  flex: 1 1 240px;
}
.body-text-section-heading .settings-group-title {
  margin-bottom: 6px;
}
.body-text-section-description {
  margin: 0;
  color: var(--text-secondary);
  font-size: 0.892857rem;
  line-height: 1.5;
}
.toolbar-button-row {
  cursor: default;
  gap: 12px;
}
.toolbar-button-icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex: none;
  border: 1px solid var(--theme-line-soft);
  border-radius: 8px;
  background: var(--surface-main);
  color: var(--text-secondary);
}
.toolbar-button-toggle {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
  margin-left: auto;
}
.toolbar-button-lock-hint {
  color: var(--text-tertiary);
  font-size: 0.821429rem;
  white-space: nowrap;
}
.ai-prompt-form-card {
  padding: 18px;
  margin-bottom: 16px;
}
.ai-prompt-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.ai-prompt-form-header strong {
  color: var(--text-primary);
  font-size: 0.964286rem;
  font-weight: 620;
}
.ai-prompt-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ai-prompt-field-label {
  color: var(--text-primary);
  font-size: 0.892857rem;
  font-weight: 560;
}
.ai-prompt-input,
.ai-prompt-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 9px 12px;
  border: 1px solid var(--theme-line);
  border-radius: 8px;
  background: var(--surface-main);
  color: var(--text-primary);
  font-family: var(--ui-font);
  font-size: 0.928571rem;
  line-height: 1.5;
}
.ai-prompt-textarea {
  resize: vertical;
  min-height: 92px;
}
.ai-prompt-input:focus,
.ai-prompt-textarea:focus {
  outline: none;
  border-color: var(--accent);
}
.ai-prompt-input::placeholder,
.ai-prompt-textarea::placeholder {
  color: var(--text-tertiary);
}
.ai-prompt-mode-group {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.ai-prompt-mode-option {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 9px;
  background: var(--surface-main);
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
  transition:
    border-color 140ms ease,
    background-color 140ms ease;
}
.ai-prompt-mode-option:hover {
  background: var(--surface-hover);
}
.ai-prompt-mode-option.is-selected {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 9%, var(--surface-main));
}
.ai-prompt-mode-option strong {
  font-size: 0.928571rem;
  font-weight: 590;
  color: var(--text-primary);
}
.ai-prompt-mode-option small {
  font-size: 0.821429rem;
  line-height: 1.4;
  color: var(--text-secondary);
}
.ai-prompt-mode-option:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.ai-prompt-error {
  margin: 0;
  color: var(--danger, #c43c35);
  font-size: 0.857143rem;
}
.ai-prompt-form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.ai-prompt-row {
  cursor: default;
  align-items: flex-start;
  gap: 14px;
}
.ai-prompt-row-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.ai-prompt-row-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.ai-prompt-row-title strong {
  color: var(--text-primary);
  font-size: 0.964286rem;
  font-weight: 590;
  overflow-wrap: anywhere;
}
.ai-prompt-mode-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.785714rem;
  font-weight: 540;
  background: var(--surface-muted);
  color: var(--text-secondary);
}
.ai-prompt-mode-badge.is-send {
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  color: var(--accent);
}
.ai-prompt-row-preview {
  margin: 0;
  color: var(--text-secondary);
  font-size: 0.857143rem;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.ai-prompt-row-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.ai-prompt-action-button {
  min-height: 28px;
  padding: 0 10px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 7px;
  background: var(--surface-main);
  color: var(--text-secondary);
  font-size: 0.821429rem;
  cursor: pointer;
}
.ai-prompt-action-button:hover {
  background: var(--surface-hover);
  color: var(--text-primary);
}
.ai-prompt-action-button.is-danger:hover {
  border-color: color-mix(in srgb, var(--danger, #c43c35) 45%, transparent);
  color: var(--danger, #c43c35);
}
.ai-prompt-action-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.ai-prompt-empty {
  margin: 0;
}
@media (max-width: 640px) {
  .ai-prompt-mode-group {
    grid-template-columns: 1fr;
  }
}
</style>
