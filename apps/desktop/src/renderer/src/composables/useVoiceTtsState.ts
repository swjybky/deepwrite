import { computed, ref, type Ref } from "vue";
import type {
  VoiceTtsLocalStatus,
  VoiceTtsProfileId,
  VoiceTtsSettings,
  VoiceTtsSettingsInput
} from "@deepwrite/contracts";
import { deepwriteApi } from "../api/deepwrite";
import { isTtsProfileReady } from "./voiceTtsOptions";

// A schema-free placeholder keeps this module out of the startup bundle's
// Zod graph. The main process replaces it as soon as ensureLoaded() resolves.
const INITIAL_PROFILE_VOICES: Readonly<Record<VoiceTtsProfileId, string>> = {
  "mimo-token-plan": "mimo_default",
  "mimo-api": "mimo_default",
  "aliyun-token-plan": "Cherry",
  "aliyun-api": "Cherry",
  "deepseek-api": "stella",
  "official-site": "stella",
  "openai-compatible": "alloy",
  "local-kokoro": "3"
};
const INITIAL_PROFILE_IDS = Object.keys(
  INITIAL_PROFILE_VOICES
) as VoiceTtsProfileId[];

function createInitialVoiceTtsSettings(): VoiceTtsSettings {
  return {
    activeProfileId: "mimo-token-plan",
    editorButtonEnabled: false,
    readSelectionOnly: true,
    speed: 1,
    localMirrorBaseUrl: "",
    localCustomDir: "",
    profiles: INITIAL_PROFILE_IDS.map((id) => ({
      id,
      baseUrl: "",
      model: "",
      voice: INITIAL_PROFILE_VOICES[id],
      hasApiKey: false
    }))
  };
}

const settings: Ref<VoiceTtsSettings> = ref(createInitialVoiceTtsSettings());
const localStatus: Ref<VoiceTtsLocalStatus | null> = ref(null);
const loaded = ref(false);
const loading = ref(false);
let loadPromise: Promise<void> | undefined;
let subscribed = false;

function voiceTtsApi() {
  return deepwriteApi()?.voice?.tts;
}

function subscribeToLocalStatus(): void {
  if (subscribed) return;
  const api = voiceTtsApi();
  if (!api) return;
  subscribed = true;
  api.subscribe((event) => {
    if (event.kind === "local-status") applyVoiceTtsLocalStatus(event.status);
  });
}

export function toVoiceTtsSettingsInput(
  value: VoiceTtsSettings
): VoiceTtsSettingsInput {
  return {
    activeProfileId: value.activeProfileId,
    sitePriceVersion: value.sitePriceVersion,
    editorButtonEnabled: value.editorButtonEnabled,
    readSelectionOnly: value.readSelectionOnly,
    speed: value.speed,
    localMirrorBaseUrl: value.localMirrorBaseUrl,
    localCustomDir: value.localCustomDir,
    profiles: value.profiles.map((profile) => ({
      id: profile.id,
      baseUrl: profile.baseUrl,
      model: profile.model,
      voice: profile.voice
    }))
  };
}

async function fetchVoiceTtsState(): Promise<void> {
  const api = voiceTtsApi();
  if (!api) return;
  subscribeToLocalStatus();
  const [nextSettings, nextLocalStatus] = await Promise.all([
    api.getSettings(),
    api.getLocalStatus().catch(() => null)
  ]);
  settings.value = nextSettings;
  if (nextLocalStatus) localStatus.value = nextLocalStatus;
  loaded.value = true;
}

export function applyVoiceTtsSettings(next: VoiceTtsSettings): void {
  settings.value = next;
}

export function applyVoiceTtsLocalStatus(next: VoiceTtsLocalStatus): void {
  localStatus.value = next;
}

export function useVoiceTtsState() {
  const activeProfile = computed(
    () =>
      settings.value.profiles.find(
        (profile) => profile.id === settings.value.activeProfileId
      ) ?? settings.value.profiles[0]!
  );
  const isActiveProfileReady = computed(
    () =>
      activeProfile.value.id === "official-site" ||
      isTtsProfileReady(activeProfile.value, localStatus.value)
  );
  const hasAnyConfiguredProfile = computed(() =>
    settings.value.profiles.some((profile) =>
      isTtsProfileReady(profile, localStatus.value)
    )
  );

  function ensureLoaded(): Promise<void> {
    if (loaded.value) return Promise.resolve();
    if (loadPromise) return loadPromise;
    loading.value = true;
    loadPromise = fetchVoiceTtsState()
      .catch(() => undefined)
      .finally(() => {
        loading.value = false;
        loadPromise = undefined;
      });
    return loadPromise;
  }

  function reload(): Promise<void> {
    loaded.value = false;
    return ensureLoaded();
  }

  return {
    settings,
    localStatus,
    loaded,
    loading,
    activeProfile,
    isActiveProfileReady,
    hasAnyConfiguredProfile,
    ensureLoaded,
    reload,
    applySettings: applyVoiceTtsSettings,
    applyLocalStatus: applyVoiceTtsLocalStatus
  };
}
