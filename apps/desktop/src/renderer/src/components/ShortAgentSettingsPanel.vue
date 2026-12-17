<script setup lang="ts">
import { builtinAgentSystemPrompt } from "@deepwrite/contracts";
import { SHORT_AGENT_SUBAGENT_SYSTEM_PROMPT_MAX_LENGTH } from "@deepwrite/contracts/renderer";
import { computed, ref, shallowRef, watch } from "vue";
import {
  useWorkspaceAgentEditor,
  type WritingSettings
} from "../composables/useWorkspaceAgentEditor";
import { mysteryLabels } from "../features/mystery/mysterySharedLabels";
import { createScopedTranslator, locale } from "../i18n";
import { formatError } from "../i18n/errors";
import { wm } from "../i18n/weMedia";
import { uiMessage } from "../ui-feedback";
import { academicAgentT } from "./academic/academicAgentLabels";

const t = createScopedTranslator("components.shortAgentSettingsPanel");
const props = defineProps<{ runtimeAvailable: boolean }>();
type WritingType = WritingSettings["workspaceType"];
const tabs = computed(
  () =>
    [
      { type: "short", label: t("shortStory") },
      { type: "script", label: t("screenplay") },
      { type: "long", label: t("novel") },
      { type: "wemedia", label: wm("type") },
      { type: "academic", label: academicAgentT("tabLabel") },
      { type: "mystery", label: mysteryLabels("murderMystery") }
    ] as const
);
const editor = useWorkspaceAgentEditor();
const activeType = ref<WritingType>("short");
const settings = shallowRef<WritingSettings>();
const drafts = ref<Partial<Record<WritingType, string>>>({});
const loading = ref(false);
const saving = ref(false);
const loadError = ref("");
const defaultPrompt = computed(() =>
  builtinAgentSystemPrompt(activeType.value, locale.value)
);
const savedPrompt = computed(
  () => settings.value?.agents[0]?.systemPrompt ?? defaultPrompt.value
);
const prompt = computed({
  get: () => drafts.value[activeType.value] ?? savedPrompt.value,
  set: (value: string) => {
    drafts.value[activeType.value] = value;
  }
});
const limit = computed(() =>
  activeType.value === "wemedia" || activeType.value === "academic"
    ? SHORT_AGENT_SUBAGENT_SYSTEM_PROMPT_MAX_LENGTH
    : 200_000
);
const invalid = computed(
  () => !prompt.value.trim() || prompt.value.length > limit.value
);
const disabled = computed(() => !props.runtimeAvailable || saving.value);

async function load() {
  const type = activeType.value;
  settings.value = undefined;
  loadError.value = "";
  if (!props.runtimeAvailable) return;
  loading.value = true;
  try {
    const result = await editor.load(type);
    if (type !== activeType.value) return;
    if (result?.workspaceType !== type || !result.agents.length) {
      loadError.value = t("loadFailed");
      return;
    }
    settings.value = result;
  } catch (error) {
    if (type === activeType.value)
      loadError.value = formatError(error, t("loadFailed"));
  } finally {
    if (type === activeType.value) loading.value = false;
  }
}
watch(activeType, load, { immediate: true });

async function save() {
  if (disabled.value || invalid.value || !settings.value) return;
  saving.value = true;
  try {
    const result = await editor.savePrompt(settings.value, prompt.value);
    if (!result) throw new Error(t("saveFailed"));
    settings.value = result;
    delete drafts.value[result.workspaceType];
    uiMessage.success(t("saved"));
  } catch (error) {
    uiMessage.error(formatError(error, t("saveFailed")));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="workspace-agent-settings" :aria-label="t('systemPrompt')">
    <div class="workspace-tabs" role="tablist" :aria-label="t('writingType')">
      <button
        v-for="tab in tabs"
        :key="tab.type"
        type="button"
        role="tab"
        :aria-selected="activeType === tab.type"
        :disabled="saving"
        @click="activeType = tab.type"
      >
        {{ tab.label }}
      </button>
    </div>
    <p v-if="loading" role="status">{{ t("loading") }}</p>
    <div v-else-if="loadError" role="alert">
      <p>{{ loadError }}</p>
      <button type="button" class="dialog-secondary-button" @click="load">
        {{ t("retry") }}
      </button>
    </div>
    <template v-else>
      <label for="workspace-agent-prompt">{{ t("systemPrompt") }}</label>
      <textarea
        id="workspace-agent-prompt"
        :key="activeType"
        v-model="prompt"
        :disabled="disabled"
        :aria-invalid="invalid"
        spellcheck="false"
      />
      <div class="prompt-actions">
        <span v-if="!runtimeAvailable" role="status">{{ t("preview") }}</span>
        <span v-else-if="invalid" role="alert">{{
          prompt.trim() ? t("tooLong", { limit }) : t("required")
        }}</span>
        <button
          type="button"
          class="dialog-secondary-button"
          :disabled="disabled || prompt === defaultPrompt"
          @click="prompt = defaultPrompt"
        >
          {{ t("restore") }}
        </button>
        <button
          type="button"
          class="dialog-primary-button"
          :disabled="disabled || invalid || prompt === savedPrompt"
          @click="save"
        >
          {{ saving ? t("saving") : t("save") }}
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.workspace-agent-settings {
  display: grid;
  gap: 14px;
  grid-template-columns: minmax(0, 1fr);
  color: var(--text-primary);
}
.workspace-tabs {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 4px;
  margin-bottom: 10px;
  padding: 4px;
  border: 1px solid var(--theme-line-soft);
  border-radius: 11px;
  background: var(--surface-muted);
}
.workspace-tabs button {
  min-height: 36px;
  padding: 6px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.workspace-tabs button[aria-selected="true"] {
  background: var(--surface-raised);
  color: var(--text-primary);
  box-shadow: 0 1px 3px
    color-mix(in srgb, var(--theme-foreground) 9%, transparent);
}
label {
  font-size: 1.07rem;
  font-weight: 600;
}
textarea {
  width: 100%;
  box-sizing: border-box;
  height: clamp(220px, calc(100dvh - 360px), 680px);
  padding: 14px 16px;
  resize: vertical;
  border: 1px solid var(--theme-line);
  border-radius: 10px;
  background: var(--surface-main);
  color: inherit;
  font: inherit;
  line-height: 1.7;
}
textarea:focus {
  outline: 2px solid var(--accent-soft);
  border-color: var(--accent);
}
.prompt-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
}
.prompt-actions span {
  margin-right: auto;
  color: var(--text-secondary);
}
.prompt-actions [role="alert"] {
  color: var(--danger);
}
@media (max-width: 960px) {
  .workspace-tabs {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>
