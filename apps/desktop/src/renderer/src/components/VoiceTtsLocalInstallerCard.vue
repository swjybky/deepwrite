<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { VoiceTtsLocalStatus } from "@deepwrite/contracts";
import { formatBytes } from "@deepwrite/shared";
import { registerFeatureMessages } from "../i18n";
import voiceTtsSettingsZh from "../i18n/messages/components/voiceTtsSettings/zh-CN";
import voiceTtsSettingsEn from "../i18n/messages/components/voiceTtsSettings/en-US";
import {
  LOCAL_KOKORO_VOICE_PRESETS,
  TTS_CUSTOM_VOICE_VALUE,
  isLocalKokoroPreset,
  isValidLocalSid
} from "../composables/voiceTtsOptions";
import PopupSelect from "./PopupSelect.vue";

const t = registerFeatureMessages("components.voiceTtsSettings", {
  "zh-CN": voiceTtsSettingsZh,
  "en-US": voiceTtsSettingsEn
});

const props = withDefaults(
  defineProps<{
    status: VoiceTtsLocalStatus | null;
    voice: string;
    mirrorBaseUrl: string;
    active: boolean;
    disabled?: boolean;
  }>(),
  { disabled: false }
);
const emit = defineEmits<{
  install: [];
  cancelInstall: [];
  uninstall: [];
  chooseDirectory: [];
  useProfile: [];
  "update:voice": [voice: string];
  "update:mirrorBaseUrl": [value: string];
}>();

const installState = computed(() => props.status?.state ?? "not-installed");
const platformSupported = computed(
  () => props.status?.platformSupported ?? true
);
const installing = computed(() => installState.value === "installing");
const progress = computed(() => props.status?.progress);
const percent = computed(() =>
  Math.round(
    progress.value?.percent ?? (installState.value === "installed" ? 100 : 0)
  )
);
const phaseLabel = computed(() => {
  switch (progress.value?.phase) {
    case "downloading-runtime":
      return t("installPhaseDownloadingRuntime");
    case "extracting-runtime":
      return t("installPhaseExtractingRuntime");
    case "downloading-model":
      return t("installPhaseDownloadingModel");
    case "extracting-model":
      return t("installPhaseExtractingModel");
    case "verifying":
      return t("installPhaseVerifying");
    default:
      return t("installPhaseDownloadingRuntime");
  }
});
const statusLabel = computed(() => {
  switch (installState.value) {
    case "installing":
      return t("localStatusInstalling", { percent: percent.value });
    case "installed":
      return t("localStatusInstalled");
    case "error":
      return t("localStatusFailed");
    default:
      return t("localStatusNotInstalled");
  }
});
const bytesLabel = computed(() => {
  const current = progress.value;
  if (!current || current.totalBytes <= 0) return "";
  return t("installProgressBytes", {
    done: formatBytes(current.downloadedBytes),
    total: formatBytes(current.totalBytes)
  });
});
const voiceOptions = computed(() => [
  ...LOCAL_KOKORO_VOICE_PRESETS,
  { value: TTS_CUSTOM_VOICE_VALUE, label: t("customSpeakerSid") }
]);
const customSidActive = ref(!isLocalKokoroPreset(props.voice));
const voiceSelectValue = computed<string>({
  get: () =>
    customSidActive.value || !isLocalKokoroPreset(props.voice)
      ? TTS_CUSTOM_VOICE_VALUE
      : props.voice,
  set: (value: string) => {
    if (value === TTS_CUSTOM_VOICE_VALUE) {
      customSidActive.value = true;
      return;
    }
    customSidActive.value = false;
    sidError.value = false;
    emit("update:voice", value);
  }
});
const sidDraft = ref(isLocalKokoroPreset(props.voice) ? "" : props.voice);
const sidError = ref(false);
watch(
  () => props.voice,
  (voice) => {
    if (isLocalKokoroPreset(voice)) {
      customSidActive.value = false;
      sidDraft.value = "";
      sidError.value = false;
      return;
    }
    customSidActive.value = true;
    sidDraft.value = voice;
  }
);
function commitSid(): void {
  const value = sidDraft.value.trim();
  if (!isValidLocalSid(value)) {
    sidError.value = true;
    return;
  }
  sidError.value = false;
  emit("update:voice", value);
}
const mirrorDraft = ref(props.mirrorBaseUrl);
watch(
  () => props.mirrorBaseUrl,
  (value) => {
    if (value !== mirrorDraft.value) mirrorDraft.value = value;
  }
);
function commitMirror(): void {
  const value = mirrorDraft.value.trim();
  if (value === props.mirrorBaseUrl) return;
  emit("update:mirrorBaseUrl", value);
}
</script>

<template>
  <div class="tts-local-card">
    <div class="tts-local-header">
      <div class="tts-local-heading">
        <strong>{{ t("localInstallerTitle") }}</strong>
        <small>{{ t("localInstallerSubtitle") }}</small>
      </div>
      <span
        class="tts-local-status"
        :class="`is-${installState}`"
        role="status"
      >
        {{ statusLabel }}
      </span>
    </div>
    <p class="tts-local-description">
      {{ t("localInstallerDescription") }}
    </p>

    <div v-if="!platformSupported" class="tts-local-notice is-muted">
      {{ t("localStatusPlatformUnsupported") }}
      <small>{{ t("localPlatformUnsupportedHint") }}</small>
    </div>
    <div
      v-else-if="installState === 'error' && status?.errorMessage"
      class="tts-local-notice is-danger"
    >
      {{ status.errorMessage }}
    </div>

    <div v-if="installing && progress" class="tts-local-progress-area">
      <div class="tts-local-progress-meta">
        <span>{{
          t("installProgressDetail", {
            phase: phaseLabel,
            percent: percent
          })
        }}</span>
        <span v-if="bytesLabel">{{ bytesLabel }}</span>
      </div>
      <div
        class="tts-local-progress-track"
        role="progressbar"
        :aria-valuenow="percent"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <span
          class="tts-local-progress-fill"
          :style="{ width: `${percent}%` }"
        />
      </div>
    </div>

    <div class="tts-local-fields">
      <div class="settings-item settings-select-item">
        <span class="settings-item-text"
          ><strong>{{ t("localSpeakerVoice") }}</strong
          ><small>{{ t("localSpeakerHint") }}</small></span
        >
        <PopupSelect
          class="general-select-control"
          :model-value="voiceSelectValue"
          :options="voiceOptions"
          :accessible-label="t('localSpeakerVoice')"
          align="end"
          :disabled="disabled || installing"
          @update:model-value="voiceSelectValue = String($event)"
        />
      </div>
      <label v-if="customSidActive" class="settings-item settings-select-item">
        <span class="settings-item-text"
          ><strong>{{ t("customSpeakerSid") }}</strong
          ><small>{{
            sidError ? t("customSpeakerSidInvalid") : t("customSpeakerSidHint")
          }}</small></span
        >
        <input
          v-model="sidDraft"
          class="voice-input"
          :class="{ 'is-invalid': sidError }"
          type="text"
          inputmode="numeric"
          spellcheck="false"
          autocomplete="off"
          :placeholder="t('customSpeakerSidHint')"
          @change="commitSid"
          @blur="commitSid"
        />
      </label>
      <label class="settings-item settings-select-item">
        <span class="settings-item-text"
          ><strong>{{ t("localMirrorBaseUrl") }}</strong
          ><small>{{ t("localMirrorHint") }}</small></span
        >
        <input
          v-model="mirrorDraft"
          class="voice-input"
          type="url"
          inputmode="url"
          spellcheck="false"
          autocomplete="off"
          :placeholder="t('localMirrorPlaceholder')"
          :disabled="disabled || installing"
          @change="commitMirror"
          @blur="commitMirror"
        />
      </label>
    </div>

    <div
      v-if="installState === 'installed' && status?.installDir"
      class="tts-local-directory"
      :title="status.installDir"
    >
      <span>{{ t("installDirectory") }}</span>
      <code>{{ status.installDir }}</code>
    </div>

    <div class="tts-local-actions">
      <template v-if="installing">
        <button
          class="voice-button"
          type="button"
          :disabled="disabled"
          @click="emit('cancelInstall')"
        >
          {{ t("cancelInstall") }}
        </button>
      </template>
      <template v-else-if="installState === 'installed'">
        <span v-if="active" class="tts-local-active">
          {{ t("currentlyActive") }}
        </span>
        <button
          v-else
          class="voice-button is-primary"
          type="button"
          :disabled="disabled"
          @click="emit('useProfile')"
        >
          {{ t("setAsActiveTts") }}
        </button>
        <button
          class="voice-button"
          type="button"
          :disabled="disabled"
          @click="emit('chooseDirectory')"
        >
          {{ t("changeDirectory") }}
        </button>
        <button
          class="voice-button is-danger-subtle"
          type="button"
          :disabled="disabled"
          @click="emit('uninstall')"
        >
          {{ t("uninstallLocal") }}
        </button>
      </template>
      <template v-else>
        <button
          class="voice-button is-primary"
          type="button"
          :disabled="disabled || !platformSupported"
          @click="emit('install')"
        >
          {{ t("installLocalTts") }}
        </button>
        <button
          class="voice-button"
          type="button"
          :disabled="disabled || !platformSupported"
          @click="emit('chooseDirectory')"
        >
          {{ t("importLocalDirectory") }}
        </button>
      </template>
    </div>
  </div>
</template>
<style scoped src="./settings-page.css"></style>
<style scoped src="./voice-settings.css"></style>
