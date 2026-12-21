<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { registerFeatureMessages } from "../i18n";
import voiceTtsSettingsZh from "../i18n/messages/components/voiceTtsSettings/zh-CN";
import voiceTtsSettingsEn from "../i18n/messages/components/voiceTtsSettings/en-US";
import type { useVoiceTtsSettings } from "../composables/useVoiceTtsSettings";
import {
  TTS_CUSTOM_VOICE_VALUE,
  VOICE_TTS_ACCESS_OPTIONS,
  VOICE_TTS_PROVIDER_OPTIONS,
  isTtsVoicePreset,
  ttsVoicePresets
} from "../composables/voiceTtsOptions";
import PopupSelect from "./PopupSelect.vue";

const t = registerFeatureMessages("components.voiceTtsSettings", {
  "zh-CN": voiceTtsSettingsZh,
  "en-US": voiceTtsSettingsEn
});

const props = defineProps<{
  configuration: ReturnType<typeof useVoiceTtsSettings>;
  disabled: boolean;
}>();
const {
  provider,
  accessMode,
  apiKey,
  currentProfile,
  keyConfigured,
  removeCurrentKey,
  resetCurrentEndpoint
} = props.configuration;
const forceCustomVoice = ref(false);

const providerLabel = computed(
  () =>
    VOICE_TTS_PROVIDER_OPTIONS.find((option) => option.value === provider.value)
      ?.label ?? provider.value
);
const voicePresets = computed(() => ttsVoicePresets(provider.value));
const voiceOptions = computed(() => [
  ...voicePresets.value,
  { value: TTS_CUSTOM_VOICE_VALUE, label: t("customVoice") }
]);
const voiceSelectValue = computed<string>({
  get: () =>
    forceCustomVoice.value ||
    !isTtsVoicePreset(provider.value, currentProfile.value.voice)
      ? TTS_CUSTOM_VOICE_VALUE
      : currentProfile.value.voice,
  set: (value: string) => {
    if (value === TTS_CUSTOM_VOICE_VALUE) {
      forceCustomVoice.value = true;
      return;
    }
    forceCustomVoice.value = false;
    currentProfile.value.voice = value;
  }
});
const showCustomVoice = computed(
  () =>
    forceCustomVoice.value ||
    !isTtsVoicePreset(provider.value, currentProfile.value.voice)
);
const apiKeyOptional = computed(() => provider.value === "openai-compatible");

function setProvider(value: string): void {
  if (
    value !== "mimo" &&
    value !== "aliyun" &&
    value !== "deepseek" &&
    value !== "openai-compatible"
  )
    return;
  provider.value = value;
}

function setAccessMode(value: string): void {
  if (value !== "token-plan" && value !== "api") return;
  accessMode.value = value;
}

function restoreDefaults(): void {
  forceCustomVoice.value = false;
  resetCurrentEndpoint();
}

watch(provider, () => {
  forceCustomVoice.value = false;
});
</script>

<template>
  <div class="voice-model-fields">
    <div class="settings-item settings-select-item">
      <span class="settings-item-text"
        ><strong>{{ t("provider") }}</strong
        ><small>{{ t("selectReadAloudService") }}</small></span
      >
      <PopupSelect
        class="general-select-control"
        :model-value="provider"
        :options="VOICE_TTS_PROVIDER_OPTIONS"
        :accessible-label="t('ttsProvider')"
        align="end"
        :disabled="disabled"
        @update:model-value="setProvider(String($event))"
      />
    </div>
    <div class="settings-item settings-select-item">
      <span class="settings-item-text"
        ><strong>{{ t("accessMode") }}</strong
        ><small>{{
          t("tokenPlanAndOpenPlatformSettingsAreSavedSeparately")
        }}</small></span
      >
      <PopupSelect
        class="general-select-control"
        :model-value="accessMode"
        :options="VOICE_TTS_ACCESS_OPTIONS"
        :accessible-label="t('ttsAccessMode')"
        align="end"
        :disabled="
          disabled ||
          provider === 'openai-compatible' ||
          provider === 'deepseek'
        "
        @update:model-value="setAccessMode(String($event))"
      />
    </div>
    <label class="settings-item settings-select-item">
      <span class="settings-item-text"
        ><strong>API Key</strong
        ><small
          >{{ providerLabel }} ·
          {{
            keyConfigured
              ? t("keySavedLeaveBlankToKeep")
              : t("keyNotConfigured")
          }}</small
        ></span
      >
      <input
        v-model="apiKey"
        class="voice-input"
        type="password"
        autocomplete="new-password"
        :placeholder="
          keyConfigured ? t('leaveBlankToKeepExistingKey') : t('enterAPIKey')
        "
      />
    </label>
    <div v-if="apiKeyOptional" class="settings-item">
      <span class="settings-item-text"
        ><small>{{ t("apiKeyOptionalForLoopback") }}</small></span
      >
    </div>
    <div v-if="keyConfigured" class="settings-item">
      <span class="settings-item-text"
        ><strong>{{ t("savedKey") }}</strong
        ><small>{{
          t("savedKeysAreNotDisplayedSaveSettingsAfterRemoving")
        }}</small></span
      >
      <button class="voice-button" type="button" @click="removeCurrentKey">
        {{ t("removeKey") }}
      </button>
    </div>
    <label class="settings-item settings-select-item">
      <span class="settings-item-text"
        ><strong>{{ t("ttsEndpoint") }}</strong
        ><small>{{ t("ttsEndpointHint") }}</small></span
      >
      <input
        v-model="currentProfile.baseUrl"
        class="voice-input"
        type="url"
        inputmode="url"
        spellcheck="false"
        autocomplete="off"
        :placeholder="apiKeyOptional ? t('loopbackEndpointHint') : undefined"
      />
    </label>
    <label
      v-if="provider !== 'deepseek'"
      class="settings-item settings-select-item"
    >
      <span class="settings-item-text"
        ><strong>{{ t("ttsModel") }}</strong
        ><small>{{ t("availableTtsModelsDependOnTheProvider") }}</small></span
      >
      <input
        v-model="currentProfile.model"
        class="voice-input"
        type="text"
        spellcheck="false"
        autocomplete="off"
      />
    </label>
    <div class="settings-item settings-select-item">
      <span class="settings-item-text"
        ><strong>{{ t("voicePreset") }}</strong
        ><small>{{ t("customVoiceHint") }}</small></span
      >
      <PopupSelect
        class="general-select-control"
        :model-value="voiceSelectValue"
        :options="voiceOptions"
        :accessible-label="t('chooseVoicePreset')"
        align="end"
        :disabled="disabled"
        @update:model-value="voiceSelectValue = String($event)"
      />
    </div>
    <label v-if="showCustomVoice" class="settings-item settings-select-item">
      <span class="settings-item-text"
        ><strong>{{ t("customVoice") }}</strong
        ><small>{{ t("customVoiceHint") }}</small></span
      >
      <input
        v-model="currentProfile.voice"
        class="voice-input"
        type="text"
        spellcheck="false"
        autocomplete="off"
        :placeholder="t('customVoicePlaceholder')"
      />
    </label>
    <div class="settings-item">
      <span class="settings-item-text"
        ><strong>{{ t("defaultSettings") }}</strong
        ><small>{{ t("restoreTheDefaultEndpointModelAndVoice") }}</small></span
      >
      <button class="voice-button" type="button" @click="restoreDefaults">
        {{ t("restoreDefaults") }}
      </button>
    </div>
  </div>
</template>
<style scoped src="./settings-page.css"></style>
<style scoped src="./voice-settings.css"></style>
