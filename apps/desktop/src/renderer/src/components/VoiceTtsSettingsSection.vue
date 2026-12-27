<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, onMounted, ref } from "vue";
import type { VoiceTtsProfileId } from "@deepwrite/contracts";
import { registerFeatureMessages } from "../i18n";
import voiceTtsSettingsZh from "../i18n/messages/components/voiceTtsSettings/zh-CN";
import voiceTtsSettingsEn from "../i18n/messages/components/voiceTtsSettings/en-US";
import { uiMessage } from "../ui-feedback";
import AgentTeamSwitch from "./AgentTeamSwitch.vue";
import EditorReadAloudButton from "./EditorReadAloudButton.vue";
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
  currentProfile,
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
const editing = ref(false);
const uiDisabled = computed(() => disabled.value || !props.runtimeAvailable);
const editingIsLocal = computed(
  () => settings.value.activeProfileId === "local-kokoro"
);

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

const { catalog, confirmSiteTool, siteToolPrice } = useSiteTools();
const isSite = computed(() => currentProfile.value.id === "official-site");
const configuredOptions = computed(() =>
  settings.value.profiles
    .filter((profile) =>
      profile.id === "official-site"
        ? catalog.value || isSite.value
        : isTtsProfileReady(profile, localStatus.value)
    )
    .map((profile) => ({
      value: profile.id,
      label: VOICE_TTS_PROFILE_LABELS[profile.id],
      description:
        profile.id === "official-site"
          ? siteToolPrice("tts")
          : `${profile.model} · ${voiceLabelFor(profile)}`
    }))
);
const activeModelSummary = computed(() => {
  const profile = currentProfile.value;
  if (isSite.value)
    return profile.hasApiKey ? siteToolPrice("tts") : t("missingSiteKey");
  if (!isTtsProfileReady(profile, localStatus.value))
    return t("noReadAloudModelConfigured");
  return `${profile.model} · ${voiceLabelFor(profile)}`;
});
const available = computed(() =>
  settings.value.profiles.find(
    (profile) =>
      profile.id !== "local-kokoro" &&
      profile.id !== "official-site" &&
      !isTtsProfileReady(profile, localStatus.value)
  )
);
const canEdit = computed(
  () =>
    settings.value.activeProfileId !== "local-kokoro" &&
    isTtsProfileReady(currentProfile.value, localStatus.value)
);

async function selectProfile(value: string): Promise<void> {
  if (value === "official-site") {
    const version = await confirmSiteTool("tts");
    if (version) await setActiveProfile(value, version);
    return;
  }
  const profile = settings.value.profiles.find(
    (profile) => profile.id === value
  );
  if (profile) await setActiveProfile(profile.id);
}

function openEditor(add = false): void {
  beginEdit(add ? available.value?.id : undefined);
  editing.value = true;
}

function closeEditor(): void {
  cancelEdit();
  editing.value = false;
}

async function saveSettings(): Promise<void> {
  if (await save()) editing.value = false;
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
const testDisabled = computed(
  () => !props.runtimeAvailable || !loaded.value || editing.value
);

onMounted(() => {
  void ttsState.reload();
});

onDeactivated(stopTest);
onBeforeUnmount(configuration.dispose);

function updateVoice(value: string): void {
  void setLocalVoice(value);
}
function updateMirror(value: string): void {
  void setLocalMirrorBaseUrl(value);
}
</script>

<template>
  <section class="tts-settings-group">
    <h2 class="settings-group-title">
      {{ t("ttsModelConfiguration") }}
    </h2>
    <div v-if="!editing" class="settings-card">
      <div class="settings-item settings-select-item">
        <span class="settings-item-text">
          <strong>{{ t("currentTtsModel") }}</strong>
          <small>{{ activeModelSummary }}</small>
        </span>
        <PopupSelect
          v-if="configuredOptions.length"
          class="general-select-control"
          :model-value="settings.activeProfileId"
          :options="configuredOptions"
          :accessible-label="t('currentTtsModelConfiguration')"
          :placeholder="t('selectReadAloudService')"
          align="end"
          :disabled="uiDisabled"
          @update:model-value="selectProfile(String($event))"
        />
      </div>
      <div v-if="isSite" class="settings-item settings-select-item">
        <span class="settings-item-text"
          ><strong>{{ t("voicePreset") }}</strong></span
        >
        <PopupSelect
          class="general-select-control"
          :model-value="currentProfile.voice"
          :options="DEEPSEEK_VOICE_PRESETS"
          :accessible-label="t('chooseVoicePreset')"
          align="end"
          :disabled="uiDisabled"
          @update:model-value="setSiteVoice(String($event))"
        />
      </div>
      <div class="settings-item">
        <span class="settings-item-text"
          ><strong>{{ t("modelSettings") }}</strong
          ><small>{{ t("manageServiceKeysEndpointsAndVoices") }}</small></span
        >
        <div class="voice-model-actions">
          <button
            v-if="isSite"
            class="voice-button"
            type="button"
            :disabled="uiDisabled"
            @click="selectProfile('official-site')"
          >
            {{ t("confirmPrice") }}
          </button>
          <button
            v-else-if="canEdit"
            class="voice-button"
            type="button"
            :disabled="uiDisabled"
            @click="openEditor()"
          >
            {{ t("edit") }}
          </button>
          <button
            v-if="available"
            class="voice-button is-primary"
            type="button"
            :disabled="uiDisabled"
            @click="openEditor(true)"
          >
            {{ t("addConfiguration") }}
          </button>
        </div>
      </div>
      <div v-if="!loaded" class="settings-item">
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
    <form
      v-else
      class="settings-card"
      novalidate
      @submit.prevent="saveSettings"
    >
      <fieldset class="voice-profile-fieldset" :disabled="uiDisabled">
        <p v-if="editingIsLocal" class="tts-settings-hint">
          {{ t("noReadAloudModelConfigured") }}
        </p>
        <VoiceTtsProfileFields
          v-else
          :configuration="configuration"
          :disabled="uiDisabled"
        />
      </fieldset>
      <div class="settings-item">
        <span class="settings-item-text"
          ><small>{{
            t("saveAndUseTts", {
              arg0: VOICE_TTS_PROFILE_LABELS[settings.activeProfileId]
            })
          }}</small></span
        >
        <div class="voice-model-actions">
          <button
            class="voice-button"
            type="button"
            :disabled="saving"
            @click="closeEditor"
          >
            {{ t("cancel") }}
          </button>
          <button
            class="voice-button is-primary"
            type="submit"
            :disabled="uiDisabled || editingIsLocal"
          >
            {{ saving ? t("saving") : t("saveSettings") }}
          </button>
        </div>
      </div>
    </form>

    <h2 class="settings-group-title">{{ t("playbackSpeed") }}</h2>
    <div class="settings-card">
      <div class="settings-item settings-select-item">
        <span class="settings-item-text"
          ><strong>{{ t("playbackSpeed") }}</strong
          ><small>{{
            t("choosePlaybackSpeedChangesApplyImmediately")
          }}</small></span
        >
        <PopupSelect
          class="general-select-control"
          :model-value="settings.speed"
          :options="TTS_SPEED_OPTIONS"
          :accessible-label="t('playbackSpeedLabel')"
          align="end"
          :disabled="uiDisabled"
          @update:model-value="setSpeed(Number($event))"
        />
      </div>
    </div>

    <template v-if="!editing">
      <h2 class="settings-group-title">{{ t("localInstallerTitle") }}</h2>
      <VoiceTtsLocalInstallerCard
        :status="localStatus"
        :voice="localProfile.voice"
        :mirror-base-url="settings.localMirrorBaseUrl"
        :active="settings.activeProfileId === 'local-kokoro'"
        :disabled="uiDisabled"
        @install="installLocal"
        @cancel-install="cancelLocalInstall"
        @uninstall="uninstallLocal"
        @choose-directory="chooseLocalDirectory"
        @use-profile="useLocalProfile"
        @update:voice="updateVoice"
        @update:mirror-base-url="updateMirror"
      />

      <h2 class="settings-group-title">{{ t("editorButtonSection") }}</h2>
      <div class="settings-card">
        <div class="settings-item">
          <span class="settings-item-text"
            ><strong>{{ t("enableEditorReadAloudButton") }}</strong
            ><small>{{ t("enableEditorReadAloudButtonHint") }}</small></span
          >
          <AgentTeamSwitch
            :model-value="settings.editorButtonEnabled"
            :label="t('enableEditorReadAloudButton')"
            :disabled="uiDisabled"
            @update:model-value="setEditorButtonEnabled($event)"
          />
        </div>
        <div class="settings-item">
          <span class="settings-item-text"
            ><strong>{{ t("readSelectionOnly") }}</strong
            ><small>{{ t("readSelectionOnlyHint") }}</small></span
          >
          <AgentTeamSwitch
            :model-value="settings.readSelectionOnly"
            :label="t('readSelectionOnly')"
            :disabled="uiDisabled"
            @update:model-value="setReadSelectionOnly($event)"
          />
        </div>
      </div>

      <h2 class="settings-group-title">{{ t("streamingTest") }}</h2>
      <div class="settings-card tts-test-card">
        <div class="tts-test-header">
          <span class="settings-item-text"
            ><strong>{{ t("streamingTest") }}</strong
            ><small>{{
              isSite ? t("siteTest") : t("streamingTestHint")
            }}</small></span
          >
          <EditorReadAloudButton
            :state="testStatus"
            :segment-index="testSegmentIndex"
            :total-segments="testTotalSegments"
            :speed="testSpeed"
            :audio-level="testAudioLevel"
            :disabled="testDisabled"
            @start="startTest"
            @toggle-pause="toggleTestPause"
            @stop="stopTest"
            @cycle-speed="cycleTestSpeed"
          />
        </div>
        <textarea
          v-model="testText"
          rows="3"
          :aria-label="t('ttsTestTextLabel')"
          :readonly="testStatus !== 'idle'"
        />
      </div>
    </template>
  </section>
</template>
<style scoped src="./settings-page.css"></style>
<style scoped src="./voice-settings.css"></style>
<style src="./voice-tts-settings.css"></style>
