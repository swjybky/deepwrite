<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, onMounted, ref } from "vue";
import type { VoiceTtsProfileId } from "@deepwrite/contracts";
import { registerFeatureMessages } from "../i18n";
import voiceTtsSettingsZh from "../i18n/messages/components/voiceTtsSettings/zh-CN";
import voiceTtsSettingsEn from "../i18n/messages/components/voiceTtsSettings/en-US";
import { uiMessage } from "../ui-feedback";
import AgentTeamSwitch from "./AgentTeamSwitch.vue";
import EditorReadAloudButton from "./EditorReadAloudButton.vue";
import ModelServiceList from "./ModelServiceList.vue";
import PopupSelect from "./PopupSelect.vue";
import VoiceTtsLocalInstallerCard from "./VoiceTtsLocalInstallerCard.vue";
import VoiceTtsProfileFields from "./VoiceTtsProfileFields.vue";
import { useVoiceTtsSettings } from "../composables/useVoiceTtsSettings";
import { useVoiceTtsState } from "../composables/useVoiceTtsState";
import { useSiteTools } from "../composables/useSiteTools";
import { useEditorReadAloud } from "../composables/useEditorReadAloud";
import {
  DEEPSEEK_VOICE_PRESETS,
  LOCAL_KOKORO_VOICE_PRESETS,
  TTS_SPEED_OPTIONS,
  VOICE_TTS_PROFILE_LABELS,
  isTtsProfileReady,
  ttsCloudProviderForProfile,
  ttsVoicePresets
} from "../composables/voiceTtsOptions";

const t = registerFeatureMessages("components.voiceTtsSettings", {
  "zh-CN": voiceTtsSettingsZh,
  "en-US": voiceTtsSettingsEn
});
const props = defineProps<{ runtimeAvailable: boolean }>();
const ttsState = useVoiceTtsState();
const configuration = useVoiceTtsSettings({ notifications: uiMessage });
const {
  settings,
  localStatus,
  loaded,
  loading,
  saving,
  disabled,
  editor,
  localProfile,
  save,
  beginEdit,
  cancelEdit,
  setActiveProfile,
  setEditorButtonEnabled,
  setReadSelectionOnly,
  setSpeed,
  setLocalVoice,
  setSiteVoice,
  setLocalMirrorBaseUrl,
  installLocal,
  cancelLocalInstall,
  uninstallLocal,
  chooseLocalDirectory,
  useLocalProfile
} = configuration;
const uiDisabled = computed(() => disabled.value || !props.runtimeAvailable);
const optionsDisabled = computed(() => uiDisabled.value || !!editor.value);

function voiceLabelFor(profile: {
  id: VoiceTtsProfileId;
  voice: string;
}): string {
  if (profile.id === "local-kokoro") {
    return (
      LOCAL_KOKORO_VOICE_PRESETS.find(
        (preset) => preset.value === profile.voice
      )?.label ?? profile.voice
    );
  }
  const provider = ttsCloudProviderForProfile(profile.id);
  if (!provider) return profile.voice;
  return (
    ttsVoicePresets(provider).find((preset) => preset.value === profile.voice)
      ?.label ?? profile.voice
  );
}

const { confirmSiteTool, siteToolPrice } = useSiteTools();
const isSite = computed(
  () => settings.value.activeProfileId === "official-site"
);
const services = computed(() =>
  settings.value.profiles
    .filter(
      (p) => p.id === "official-site" || isTtsProfileReady(p, localStatus.value)
    )
    .map((p) => ({
      id: p.id,
      name: VOICE_TTS_PROFILE_LABELS[p.id],
      detail:
        p.id === "official-site"
          ? [
              siteToolPrice("tts"),
              isSite.value && !p.hasApiKey && t("missingSiteKey")
            ]
              .filter(Boolean)
              .join(" · ")
          : `${p.model} · ${voiceLabelFor(p)}`,
      hasApiKey: p.id !== "official-site" && p.hasApiKey ? true : undefined
    }))
);
const available = computed(() =>
  settings.value.profiles.find(
    (p) =>
      p.id !== "local-kokoro" &&
      p.id !== "official-site" &&
      !isTtsProfileReady(p, localStatus.value)
  )
);
async function selectProfile(id: VoiceTtsProfileId) {
  if (id === "official-site") {
    const version = await confirmSiteTool("tts");
    if (version) await setActiveProfile(id, version);
  } else await setActiveProfile(id);
}

const testText = ref(t("sampleText"));
const {
  status: testStatus,
  segmentIndex: testSegmentIndex,
  totalSegments: testTotalSegments,
  speed: testSpeed,
  audioLevel: testAudioLevel,
  start: startTest,
  togglePause: toggleTestPause,
  stop: stopTest,
  cycleSpeed: cycleTestSpeed
} = useEditorReadAloud({
  ownerKey: () => "settings:tts-test",
  resumeOnStop: false,
  getText: () => testText.value
});

onMounted(() => {
  void ttsState.reload();
});
onDeactivated(stopTest);
onBeforeUnmount(cancelEdit);
</script>

<template>
  <section class="tts-settings-group">
    <ModelServiceList
      v-if="loaded"
      kind="tts"
      :services="services"
      :active-id="settings.activeProfileId"
      :editor="editor"
      :can-add="!!available"
      :disabled="uiDisabled"
      :saving="saving"
      @select="selectProfile"
      @add="available && beginEdit(available.id)"
      @edit="beginEdit"
      @save="save()"
      @cancel="cancelEdit"
    >
      <VoiceTtsProfileFields
        :configuration="configuration"
        :disabled="uiDisabled"
      />
    </ModelServiceList>
    <div v-else class="settings-card">
      <div class="settings-item">
        <span class="settings-item-text"
          ><strong>{{ t("reload") }}</strong
          ><small>{{ t("readingIsOnlyAvailableInDesktopApp") }}</small></span
        >
        <button
          class="voice-button"
          type="button"
          :disabled="loading"
          @click="ttsState.reload()"
        >
          {{ loading ? t("loading") : t("reload") }}
        </button>
      </div>
    </div>

    <h2 class="settings-group-title">{{ t("localInstallerTitle") }}</h2>
    <VoiceTtsLocalInstallerCard
      :status="localStatus"
      :voice="localProfile.voice"
      :mirror-base-url="settings.localMirrorBaseUrl"
      :active="settings.activeProfileId === 'local-kokoro'"
      :disabled="optionsDisabled"
      @install="installLocal"
      @cancel-install="cancelLocalInstall"
      @uninstall="uninstallLocal"
      @choose-directory="chooseLocalDirectory"
      @use-profile="useLocalProfile"
      @update:voice="setLocalVoice"
      @update:mirror-base-url="setLocalMirrorBaseUrl"
    />

    <h2 class="settings-group-title">{{ t("readAloudOptions") }}</h2>
    <div class="settings-card">
      <div v-if="isSite" class="settings-item settings-select-item">
        <span class="settings-item-text"
          ><strong>{{ t("voicePreset") }}</strong></span
        >
        <PopupSelect
          class="general-select-control"
          :model-value="ttsState.activeProfile.value.voice"
          :options="DEEPSEEK_VOICE_PRESETS"
          :accessible-label="t('chooseVoicePreset')"
          align="end"
          :disabled="optionsDisabled"
          @update:model-value="setSiteVoice(String($event))"
        />
      </div>
      <div class="settings-item settings-select-item">
        <span class="settings-item-text"
          ><strong>{{ t("playbackSpeed") }}</strong></span
        >
        <PopupSelect
          class="general-select-control"
          :model-value="settings.speed"
          :options="TTS_SPEED_OPTIONS"
          :accessible-label="t('playbackSpeedLabel')"
          align="end"
          :disabled="optionsDisabled"
          @update:model-value="setSpeed(Number($event))"
        />
      </div>
      <div class="settings-item">
        <span class="settings-item-text"
          ><strong>{{ t("enableEditorReadAloudButton") }}</strong></span
        >
        <AgentTeamSwitch
          :model-value="settings.editorButtonEnabled"
          :label="t('enableEditorReadAloudButton')"
          :disabled="optionsDisabled"
          @update:model-value="setEditorButtonEnabled"
        />
      </div>
      <div class="settings-item">
        <span class="settings-item-text"
          ><strong>{{ t("readSelectionOnly") }}</strong></span
        >
        <AgentTeamSwitch
          :model-value="settings.readSelectionOnly"
          :label="t('readSelectionOnly')"
          :disabled="optionsDisabled"
          @update:model-value="setReadSelectionOnly"
        />
      </div>
    </div>

    <h2 class="settings-group-title">{{ t("streamingTest") }}</h2>
    <div class="settings-card tts-test-card">
      <textarea
        v-model="testText"
        rows="3"
        :aria-label="t('ttsTestTextLabel')"
        :readonly="testStatus !== 'idle'"
      />
      <div class="tts-test-header">
        <span v-if="isSite" class="settings-item-text">
          <small>{{ t("siteTest") }}</small>
        </span>
        <EditorReadAloudButton
          :preview-label="t('preview')"
          :state="testStatus"
          :segment-index="testSegmentIndex"
          :total-segments="testTotalSegments"
          :speed="testSpeed"
          :audio-level="testAudioLevel"
          :disabled="optionsDisabled"
          @start="startTest"
          @toggle-pause="toggleTestPause"
          @stop="stopTest"
          @cycle-speed="cycleTestSpeed"
        />
      </div>
    </div>
  </section>
</template>
<style scoped src="./settings-page.css"></style>
<style scoped src="./voice-settings.css"></style>
<style src="./voice-tts-settings.css"></style>
