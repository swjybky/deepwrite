<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, onMounted, ref } from "vue";
import type { VoiceProfileId } from "@deepwrite/contracts";
import { deepwriteApi } from "../api/deepwrite";
import { registerFeatureMessages } from "../i18n";
import voiceSettingsPanelZh from "../i18n/messages/components/voiceSettingsPanel/zh-CN";
import voiceSettingsPanelEn from "../i18n/messages/components/voiceSettingsPanel/en-US";
import AppIcon from "./AppIcon.vue";
import ModelServiceList from "./ModelServiceList.vue";
import PopupSelect from "./PopupSelect.vue";
import VoiceProfileFields from "./VoiceProfileFields.vue";
import VoiceInputBar from "./VoiceInputBar.vue";
import VoiceUsagePanel from "./VoiceUsagePanel.vue";
import { useVoiceSettings } from "../composables/useVoiceSettings";
import { useSiteTools } from "../composables/useSiteTools";
import { useVoiceInput } from "../composables/useVoiceInput";
import {
  VOICE_LANGUAGE_OPTIONS,
  VOICE_PROFILE_LABELS
} from "../composables/voiceSettingsOptions";
import { uiMessage } from "../ui-feedback";

const t = registerFeatureMessages("components.voiceSettingsPanel", {
  "zh-CN": voiceSettingsPanelZh,
  "en-US": voiceSettingsPanelEn
});
const props = defineProps<{ runtimeAvailable: boolean }>();
const configuration = useVoiceSettings({
  api: () => deepwriteApi()?.voice,
  notifications: uiMessage
});
const {
  settings,
  editor,
  beginEdit,
  cancelEdit,
  updateSelection,
  keyConfigured,
  loading,
  loaded,
  saving,
  usage,
  usageLoading,
  microphones,
  load,
  save,
  refreshUsage,
  refreshMicrophones
} = configuration;
const { confirmSiteTool, siteToolPrice } = useSiteTools();
const isSite = computed(
  () => settings.value.activeProfileId === "official-site"
);
const isDeepSeek = computed(
  () => isSite.value || settings.value.activeProfileId === "deepseek-api"
);
const services = computed(() =>
  settings.value.profiles
    .filter((p) => p.id === "official-site" || p.hasApiKey)
    .map((p) => ({
      id: p.id,
      name: VOICE_PROFILE_LABELS[p.id],
      detail:
        p.id === "official-site"
          ? [
              siteToolPrice("asr"),
              isSite.value && !p.hasApiKey && t("missingSiteKey")
            ]
              .filter(Boolean)
              .join(" · ")
          : p.model,
      hasApiKey: p.id === "official-site" ? undefined : p.hasApiKey
    }))
);
const available = computed(() =>
  settings.value.profiles.find((p) => p.id !== "official-site" && !p.hasApiKey)
);
async function selectProfile(id: VoiceProfileId) {
  if (id === "official-site") {
    const version = await confirmSiteTool("asr");
    if (version) await configuration.selectSite(version);
  } else await updateSelection("activeProfileId", id);
}

const testInput = ref<HTMLTextAreaElement | null>(null);
const testText = ref("");
const voice = useVoiceInput({
  sessionKey: () => `voice-settings:${settings.value.activeProfileId}`,
  draft: () => testText.value,
  input: testInput,
  updateDraft: (text) => {
    testText.value = text;
  },
  profileId: () => settings.value.activeProfileId,
  canStart: () =>
    props.runtimeAvailable && loaded.value && !saving.value && !editor.value,
  onTranscribed: () => {
    void refreshUsage();
    void refreshMicrophones();
  }
});
const { active, state, elapsedMs, levels } = voice;
const disabled = computed(
  () => !props.runtimeAvailable || !loaded.value || saving.value || active.value
);
const optionsDisabled = computed(() => disabled.value || !!editor.value);

async function startTest() {
  if (optionsDisabled.value || !keyConfigured.value) return;
  if ((await save(true)) && testInput.value?.isConnected) {
    testText.value = "";
    await voice.start();
  }
}

onDeactivated(voice.cancel);
onMounted(async () => {
  await Promise.allSettled([load(), refreshUsage()]);
  await refreshMicrophones();
});
onBeforeUnmount(configuration.dispose);
</script>

<template>
  <section>
    <ModelServiceList
      v-if="loaded"
      kind="asr"
      :services="services"
      :active-id="settings.activeProfileId"
      :editor="editor"
      :can-add="!!available"
      :disabled="disabled"
      :saving="saving"
      @select="selectProfile"
      @add="available && beginEdit(available.id)"
      @edit="beginEdit"
      @save="save()"
      @cancel="cancelEdit"
    >
      <VoiceProfileFields :configuration="configuration" :disabled="disabled" />
    </ModelServiceList>
    <div v-else class="settings-card">
      <div class="settings-item">
        <span class="settings-item-text"
          ><strong>{{ t("loadSettings") }}</strong
          ><small>{{
            t("connectToTheLocalVoiceServiceAndLoadSaved")
          }}</small></span
        >
        <button
          class="voice-button"
          type="button"
          :disabled="loading || !runtimeAvailable"
          @click="load"
        >
          {{ loading ? t("loading") : t("reload") }}
        </button>
      </div>
    </div>

    <h2 class="settings-group-title">{{ t("recordingOptions") }}</h2>
    <div class="settings-card">
      <div class="settings-item settings-select-item">
        <span class="settings-item-text"
          ><strong>{{ t("recognitionLanguage") }}</strong></span
        >
        <PopupSelect
          class="general-select-control"
          :model-value="isDeepSeek ? 'auto' : settings.language"
          :options="VOICE_LANGUAGE_OPTIONS"
          :accessible-label="t('speechRecognitionLanguage')"
          align="end"
          :disabled="optionsDisabled || isDeepSeek"
          @update:model-value="
            updateSelection(
              'language',
              $event === 'zh' || $event === 'en' ? $event : 'auto'
            )
          "
        />
      </div>
      <div class="settings-item settings-select-item">
        <span class="settings-item-text">
          <strong>{{ t("microphone") }}</strong>
          <small>{{
            isDeepSeek
              ? t("deepSeekRecordingLimit")
              : t("microphoneAccessIsRequiredForYourFirstRecordingEach")
          }}</small>
        </span>
        <div class="voice-model-actions">
          <PopupSelect
            class="general-select-control"
            :model-value="settings.microphoneId"
            :options="microphones"
            :accessible-label="t('recordingMicrophone')"
            align="end"
            :disabled="optionsDisabled"
            @update:model-value="
              updateSelection('microphoneId', String($event))
            "
          />
          <button
            class="voice-button"
            type="button"
            :disabled="optionsDisabled"
            @click="refreshMicrophones"
          >
            {{ t("refreshMicrophones") }}
          </button>
        </div>
      </div>
    </div>

    <h2 id="voice-test-title" class="settings-group-title">
      {{ t("recordingTest") }}
    </h2>
    <div class="settings-card" aria-labelledby="voice-test-title">
      <div class="settings-item">
        <span class="settings-item-text"
          ><strong>{{ t("testRecognition") }}</strong>
          <small>{{
            isSite
              ? t("siteTest")
              : t("recordWithTheCurrentConfigurationTestUsageCountsToward")
          }}</small>
        </span>
        <button
          v-if="!active"
          class="voice-button"
          type="button"
          :disabled="optionsDisabled || !keyConfigured"
          @click="startTest"
        >
          <AppIcon name="mic" :size="16" />{{ t("startRecordingTest") }}
        </button>
      </div>
      <div class="voice-test-result">
        <textarea
          ref="testInput"
          v-model="testText"
          rows="3"
          :aria-label="t('speechRecognitionTestResult')"
          :placeholder="t('recognitionResultsAppearHere')"
          :readonly="active"
        />
        <VoiceInputBar
          v-if="active"
          :state="state"
          :elapsed-ms="elapsedMs"
          :levels="levels"
          :show-send="false"
          @cancel="voice.cancel"
          @stop="voice.stop"
          @retry="voice.retry"
        />
      </div>
    </div>
    <VoiceUsagePanel
      :records="usage"
      :loading="usageLoading"
      @refresh="refreshUsage"
    />
  </section>
</template>
<style scoped src="./settings-page.css"></style>
<style scoped src="./voice-settings.css"></style>
