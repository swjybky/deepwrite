<script setup lang="ts">
import {
  LIBRARY_AGENT_SYSTEM_PROMPT_MAX_LENGTH,
  type LibraryAgentDomain,
  type LibraryAgentSettings,
  type LibraryAgentSettingsInput
} from "@deepwrite/contracts";
import { computed, ref, watch } from "vue";
import { registerFeatureMessages } from "../i18n";
import libraryAgentSettingsPanelZh from "../i18n/messages/components/libraryAgentSettingsPanel/zh-CN";
import libraryAgentSettingsPanelEn from "../i18n/messages/components/libraryAgentSettingsPanel/en-US";

const t = registerFeatureMessages("components.libraryAgentSettingsPanel", {
  "zh-CN": libraryAgentSettingsPanelZh,
  "en-US": libraryAgentSettingsPanelEn
});

const props = defineProps<{
  domain: LibraryAgentDomain;
  settings: LibraryAgentSettings | null;
  loading: boolean;
  saving: boolean;
  runtimeAvailable: boolean;
}>();

const emit = defineEmits<{
  save: [settings: LibraryAgentSettingsInput];
  reset: [domain: LibraryAgentDomain];
}>();

const profile = computed(() =>
  props.settings?.agents.find((agent) => agent.domain === props.domain)
);
const prompt = ref("");
watch(
  profile,
  (agent) => {
    prompt.value = agent?.systemPrompt ?? "";
  },
  { immediate: true }
);
const changed = computed(() => prompt.value !== profile.value?.systemPrompt);
const disabled = computed(() => !props.runtimeAvailable || props.saving);
const invalid = computed(
  () =>
    !prompt.value.trim() ||
    prompt.value.length > LIBRARY_AGENT_SYSTEM_PROMPT_MAX_LENGTH
);

function saveSettings(): void {
  if (
    !props.settings ||
    !profile.value ||
    disabled.value ||
    invalid.value ||
    !changed.value
  )
    return;
  emit("save", {
    agents: props.settings.agents.map(({ domain, systemPrompt }) => ({
      domain,
      systemPrompt: domain === props.domain ? prompt.value : systemPrompt
    }))
  });
}
</script>

<template>
  <section
    class="library-agent-settings"
    :aria-label="
      domain === 'skill' ? t('skillLibraryAgent') : t('materialLibraryAgent')
    "
  >
    <p v-if="loading" role="status">{{ t("loading") }}</p>
    <p v-else-if="!profile" role="alert">{{ t("unavailable") }}</p>
    <template v-else>
      <header>
        <label for="library-agent-prompt">
          {{ domain === "skill" ? t("skillPrompt") : t("materialPrompt") }}
        </label>
        <span>{{ t("characters", { count: prompt.length }) }}</span>
      </header>
      <textarea
        id="library-agent-prompt"
        v-model="prompt"
        :disabled="disabled"
        :aria-invalid="invalid"
        spellcheck="false"
      />
      <footer>
        <span v-if="!runtimeAvailable" role="status">{{ t("preview") }}</span>
        <span v-else-if="invalid" role="alert">{{
          prompt.trim()
            ? t("tooLong", { limit: LIBRARY_AGENT_SYSTEM_PROMPT_MAX_LENGTH })
            : t("required")
        }}</span>
        <span v-else-if="changed" role="status">{{ t("unsaved") }}</span>
        <span v-else>{{ t("contextHint") }}</span>
        <button
          type="button"
          class="dialog-secondary-button"
          :disabled="disabled"
          @click="emit('reset', domain)"
        >
          {{ t("restoreDefaults") }}
        </button>
        <button
          type="button"
          class="dialog-primary-button"
          :disabled="disabled || invalid || !changed"
          @click="saveSettings"
        >
          {{
            saving
              ? t("saving")
              : domain === "skill"
                ? t("saveSkillLibrarySettings")
                : t("saveMaterialLibrarySettings")
          }}
        </button>
      </footer>
    </template>
  </section>
</template>

<style scoped>
.library-agent-settings {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  color: var(--text-primary);
}

header,
footer {
  display: flex;
  align-items: center;
  gap: 10px;
}

header {
  justify-content: space-between;
}

label {
  font-size: 1.07rem;
  font-weight: 600;
}

textarea {
  width: 100%;
  box-sizing: border-box;
  height: clamp(220px, calc(100dvh - 300px), 680px);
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

span {
  color: var(--text-secondary);
  font-size: 0.9rem;
}

footer {
  justify-content: flex-end;
  flex-wrap: wrap;
}

footer span {
  margin-right: auto;
}

[role="alert"] {
  color: var(--danger);
}
</style>
