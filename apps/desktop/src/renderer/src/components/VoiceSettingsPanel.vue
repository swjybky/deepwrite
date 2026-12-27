<script setup lang="ts">
import { deepwriteApi } from "../api/deepwrite";
import { registerFeatureMessages } from "../i18n";
import voiceSettingsPanelZh from "../i18n/messages/components/voiceSettingsPanel/zh-CN";
import voiceSettingsPanelEn from "../i18n/messages/components/voiceSettingsPanel/en-US";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import AppIcon from "./AppIcon.vue";
import PopupSelect from "./PopupSelect.vue";
import VoiceProfileFields from "./VoiceProfileFields.vue";
import VoiceInputBar from "./VoiceInputBar.vue";
import VoiceUsagePanel from "./VoiceUsagePanel.vue";
import VoiceTtsSettingsSection from "./VoiceTtsSettingsSection.vue";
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

const props = defineProps<{
  runtimeAvailable: boolean;
  initialTab?: "asr" | "tts";
}>();
const activeTab = ref<"asr" | "tts">(props.initialTab ?? "asr");
const configuration = useVoiceSettings({
  api: () => deepwriteApi()?.voice,
  notifications: uiMessage
});
const {
  settings,
  updateSelection,
  currentProfile,
  apiKey,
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
  canStart: () => props.runtimeAvailable && loaded.value && !saving.value,
  onTranscribed: () => {
    void refreshUsage();
    void refreshMicrophones();
  }
});
const { active, state, elapsedMs, levels } = voice;
const disabled = computed(
  () => !props.runtimeAvailable || !loaded.value || saving.value || active.value
);
const profileLabel = computed(
  () => VOICE_PROFILE_LABELS[settings.value.activeProfileId]
);

const editing = ref(false);
const { catalog, confirmSiteTool, siteToolPrice } = useSiteTools();
const isSite = computed(() => currentProfile.value.id === "official-site");
const isDeepSeek = computed(
  () => isSite.value || currentProfile.value.id === "deepseek-api"
);
const configuredOptions = computed(() =>
  settings.value.profiles
    .filter((profile) =>
      profile.id === "official-site"
        ? catalog.value || isSite.value
        : profile.hasApiKey
    )
    .map((profile) => ({
      value: profile.id,
      label: VOICE_PROFILE_LABELS[profile.id],
      ...(profile.id === "official-site"
        ? { description: siteToolPrice("asr") }
        : {})
    }))
);
const available = computed(() =>
  settings.value.profiles.find(
    (profile) => profile.id !== "official-site" && !profile.hasApiKey
  )
);
async function selectProfile(value: string): Promise<void> {
  if (value === "official-site") {
    const version = await confirmSiteTool("asr");
    if (version) await configuration.selectSite(version);
    return;
  }
  const profile = settings.value.profiles.find(
    (profile) => profile.id === value
  );
  if (profile) await updateSelection("activeProfileId", profile.id);
}
function openEditor(add = false): void {
  configuration.beginEdit();
  if (add && available.value)
    settings.value.activeProfileId = available.value.id;
  editing.value = true;
}
function cancelEdit(): void {
  configuration.cancelEdit();
  editing.value = false;
}
async function saveSettings(): Promise<void> {
  if (await save()) editing.value = false;
}

async function startTest(): Promise<void> {
  if (disabled.value || editing.value) return;
  if (!apiKey.value.trim() && !keyConfigured.value) {
    uiMessage.warning(t("enterAnAPIKeyForTheCurrentVoiceConfiguration"));
    return;
  }
  if (await save(true)) {
    testText.value = "";
    await voice.start();
  }
}

watch(activeTab, (tab) => {
  if (tab === "tts") voice.cancel();
});

onMounted(async () => {
  await Promise.allSettled([load(), refreshUsage()]);
  await refreshMicrophones();
});
onBeforeUnmount(configuration.dispose);
</script>

<template>
  <div
    class="voice-panel-tabs"
    role="tablist"
    :aria-label="t('tabSpeechRecognition')"
  >
    <button
      class="voice-panel-tab"
      :class="{ 'is-active': activeTab === 'asr' }"
      type="button"
      role="tab"
      :aria-selected="activeTab === 'asr'"
      @click="activeTab = 'asr'"
    >
      {{ t("tabSpeechRecognition") }}
    </button>
    <button
      class="voice-panel-tab"
      :class="{ 'is-active': activeTab === 'tts' }"
      type="button"
      role="tab"
      :aria-selected="activeTab === 'tts'"
      @click="activeTab = 'tts'"
    >
      {{ t("tabReadAloud") }}
    </button>
  </div>
  <section v-if="activeTab === 'asr'" class="settings-group">
    <h2 class="settings-group-title">
      {{ t("speechRecognition") }}
    </h2>
    <div v-if="!editing" class="settings-card">
      <div class="settings-item settings-select-item">
        <span class="settings-item-text">
          <strong>{{ t("currentVoiceModel") }}</strong>
          <small>{{
            isSite
              ? keyConfigured
                ? siteToolPrice("asr")
                : t("missingSiteKey")
              : keyConfigured
                ? currentProfile.model
                : t("addAServiceToUseVoiceInput")
          }}</small>
        </span>
        <PopupSelect
          v-if="configuredOptions.length"
          class="general-select-control"
          :model-value="settings.activeProfileId"
          :options="configuredOptions"
          :accessible-label="t('currentVoiceConfiguration')"
          :placeholder="t('chooseService')"
          align="end"
          :disabled="disabled"
          @update:model-value="selectProfile(String($event))"
        />
      </div>
      <div class="settings-item">
        <span class="settings-item-text"
          ><strong>{{ t("modelSettings") }}</strong
          ><small>{{
            t("manageServiceKeysEndpointsAndRecognitionModels")
          }}</small></span
        >
        <div class="voice-model-actions">
          <button
            v-if="isSite"
            class="voice-button"
            type="button"
            :disabled="disabled"
            @click="selectProfile('official-site')"
          >
            {{ t("confirmPrice") }}
          </button>
          <button
            v-else-if="keyConfigured"
            class="voice-button"
            type="button"
            :disabled="disabled"
            @click="openEditor()"
          >
            {{ t("edit") }}
          </button>
          <button
            v-if="available"
            class="voice-button is-primary"
            type="button"
            :disabled="disabled"
            @click="openEditor(true)"
          >
            {{ t("addConfiguration") }}
          </button>
        </div>
      </div>
      <div v-if="!loaded" class="settings-item">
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
    <form
      v-else
      class="settings-card"
      novalidate
      @submit.prevent="saveSettings"
    >
      <fieldset class="voice-profile-fieldset" :disabled="disabled">
        <VoiceProfileFields
          :configuration="configuration"
          :disabled="disabled"
        />
      </fieldset>
      <div class="settings-item">
        <span class="settings-item-text"
          ><small>{{
            t("saveAndUseMessage", {
              arg0: profileLabel ?? ""
            })
          }}</small></span
        >
        <div class="voice-model-actions">
          <button
            class="voice-button"
            type="button"
            :disabled="saving"
            @click="cancelEdit"
          >
            {{ t("cancel") }}
          </button>
          <button
            class="voice-button is-primary"
            type="submit"
            :disabled="disabled"
          >
            {{ saving ? t("saving") : t("saveSettings") }}
          </button>
        </div>
      </div>
    </form>

    <template v-if="!editing">
      <h2 class="settings-group-title">
        {{ t("recordingOptions") }}
      </h2>
      <div class="settings-card">
        <div class="settings-item settings-select-item">
          <span class="settings-item-text"
            ><strong>{{ t("recognitionLanguage") }}</strong
            ><small v-if="!isDeepSeek">{{
              t("chooseTheSpeechRecognitionLanguageChangesApplyImmediately")
            }}</small></span
          >
          <PopupSelect
            class="general-select-control"
            :model-value="isDeepSeek ? 'auto' : settings.language"
            :options="VOICE_LANGUAGE_OPTIONS"
            :accessible-label="t('speechRecognitionLanguage')"
            align="end"
            :disabled="disabled || isDeepSeek"
            @update:model-value="
              updateSelection(
                'language',
                $event === 'zh' || $event === 'en' ? $event : 'auto'
              )
            "
          />
        </div>
        <div class="settings-item settings-select-item">
          <span class="settings-item-text"
            ><strong>{{ t("microphone") }}</strong
            ><small>{{
              t("chooseARecordingDeviceChangesApplyImmediately")
            }}</small></span
          >
          <PopupSelect
            class="general-select-control"
            :model-value="settings.microphoneId"
            :options="microphones"
            :accessible-label="t('recordingMicrophone')"
            align="end"
            :disabled="disabled"
            @update:model-value="
              updateSelection('microphoneId', String($event))
            "
          />
        </div>
        <div class="settings-item">
          <span class="settings-item-text"
            ><strong>{{ t("recordingDevice") }}</strong
            ><small>{{
              isDeepSeek
                ? t("deepSeekRecordingLimit")
                : t("microphoneAccessIsRequiredForYourFirstRecordingEach")
            }}</small></span
          >
          <button
            class="voice-button"
            type="button"
            :disabled="disabled"
            @click="refreshMicrophones"
          >
            {{ t("refreshMicrophones") }}
          </button>
        </div>
      </div>
    </template>

    <h2 id="voice-test-title" class="settings-group-title">
      {{ t("recordingTest") }}
    </h2>
    <div class="settings-card" aria-labelledby="voice-test-title">
      <div class="settings-item">
        <span class="settings-item-text"
          ><strong>{{ t("testRecognition") }}</strong
          ><small>{{
            isSite
              ? t("siteTest")
              : t("recordWithTheCurrentConfigurationTestUsageCountsToward")
          }}</small></span
        >
        <button
          v-if="!active"
          class="voice-button"
          type="button"
          :disabled="disabled || editing || !keyConfigured"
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
  <VoiceTtsSettingsSection v-else :runtime-available="runtimeAvailable" />
</template>
<style scoped src="./settings-page.css"></style>
<style scoped src="./voice-settings.css"></style>
