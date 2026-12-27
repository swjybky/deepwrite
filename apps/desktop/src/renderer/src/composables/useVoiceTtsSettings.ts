import { computed, reactive, ref } from "vue";
import type {
  VoiceTtsProfileId,
  VoiceTtsSettings,
  VoiceTtsSettingsInput
} from "@deepwrite/contracts";
import { createDefaultVoiceTtsSettings } from "@deepwrite/contracts/renderer";
import { jsonClone } from "@deepwrite/shared";
import { deepwriteApi } from "../api/deepwrite";
import { formatError } from "../i18n/errors";
import { registerFeatureMessages } from "../i18n";
import voiceTtsSettingsZh from "../i18n/messages/components/voiceTtsSettings/zh-CN";
import voiceTtsSettingsEn from "../i18n/messages/components/voiceTtsSettings/en-US";
import { useSettingsStore } from "../stores/settingsStore";
import { uiMessage } from "../ui-feedback";
import {
  isLoopbackHttp,
  isTtsProfileReady,
  ttsCloudProviderForProfile,
  ttsProfileIdForProvider,
  type VoiceTtsAccessMode,
  type VoiceTtsCloudProvider
} from "./voiceTtsOptions";
import {
  applyVoiceTtsLocalStatus,
  applyVoiceTtsSettings,
  toVoiceTtsSettingsInput,
  useVoiceTtsState
} from "./useVoiceTtsState";

const t = registerFeatureMessages("components.voiceTtsSettings", {
  "zh-CN": voiceTtsSettingsZh,
  "en-US": voiceTtsSettingsEn
});

interface VoiceTtsNotifications {
  warning(message: string): unknown;
  error(message: string): unknown;
  success(message: string): unknown;
  info?(message: string): unknown;
}

interface VoiceTtsSettingsContext {
  notifications: VoiceTtsNotifications;
}

function voiceTtsApi() {
  return deepwriteApi()?.voice?.tts;
}

function isCleanHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

export function useVoiceTtsSettings(
  context: VoiceTtsSettingsContext = { notifications: uiMessage }
) {
  const state = useVoiceTtsState();
  const { settings, localStatus, loaded, loading } = state;
  const saving = ref(false);
  const installPending = ref(false);
  const keyDrafts = reactive<Partial<Record<VoiceTtsProfileId, string>>>({});
  const clearKeys = reactive<Partial<Record<VoiceTtsProfileId, boolean>>>({});
  const rememberedAccessMode = ref<VoiceTtsAccessMode>("token-plan");
  let editSnapshot: VoiceTtsSettings | undefined;

  const currentProfile = computed(
    () =>
      settings.value.profiles.find(
        (profile) => profile.id === settings.value.activeProfileId
      ) ?? settings.value.profiles[0]!
  );
  const localProfile = computed(() =>
    settings.value.profiles.find((profile) => profile.id === "local-kokoro")!
  );
  const provider = computed<VoiceTtsCloudProvider>({
    get: () =>
      ttsCloudProviderForProfile(settings.value.activeProfileId) ??
      "openai-compatible",
    set: (value: string) => {
      if (
        value !== "mimo" &&
        value !== "aliyun" &&
        value !== "deepseek" &&
        value !== "openai-compatible"
      )
        return;
      const current = settings.value.activeProfileId;
      if (
        current !== "deepseek-api" &&
        current !== "openai-compatible" &&
        current !== "local-kokoro"
      ) {
        rememberedAccessMode.value = current.endsWith("token-plan")
          ? "token-plan"
          : "api";
      }
      settings.value.activeProfileId = ttsProfileIdForProvider(
        value,
        rememberedAccessMode.value
      );
    }
  });
  const accessMode = computed<VoiceTtsAccessMode>({
    get: () => {
      if (settings.value.activeProfileId === "deepseek-api") return "api";
      if (settings.value.activeProfileId.endsWith("token-plan"))
        return "token-plan";
      if (settings.value.activeProfileId.endsWith("-api")) return "api";
      return rememberedAccessMode.value;
    },
    set: (value: string) => {
      if (value !== "token-plan" && value !== "api") return;
      rememberedAccessMode.value = value;
      const cloud = ttsCloudProviderForProfile(settings.value.activeProfileId);
      if (!cloud || cloud === "openai-compatible" || cloud === "deepseek")
        return;
      settings.value.activeProfileId = ttsProfileIdForProvider(cloud, value);
    }
  });
  const apiKey = computed({
    get: () => keyDrafts[currentProfile.value.id] ?? "",
    set: (value: string) => {
      keyDrafts[currentProfile.value.id] = value;
      if (value.trim()) clearKeys[currentProfile.value.id] = false;
    }
  });
  const keyConfigured = computed(
    () => currentProfile.value.hasApiKey && !clearKeys[currentProfile.value.id]
  );
  const installing = computed(
    () => installPending.value || localStatus.value?.state === "installing"
  );
  const disabled = computed(() => !loaded.value || saving.value);

  function showError(error: unknown, fallback: string): void {
    context.notifications.error(formatError(error, fallback));
  }

  function clearDraftKeys(): void {
    for (const id of Object.keys(keyDrafts))
      delete keyDrafts[id as VoiceTtsProfileId];
    for (const id of Object.keys(clearKeys))
      delete clearKeys[id as VoiceTtsProfileId];
  }

  function beginEdit(profileId?: VoiceTtsProfileId): void {
    editSnapshot = jsonClone(settings.value);
    if (profileId) {
      settings.value.activeProfileId = profileId;
      if (
        profileId !== "deepseek-api" &&
        profileId !== "openai-compatible" &&
        profileId !== "local-kokoro"
      ) {
        rememberedAccessMode.value = profileId.endsWith("-api")
          ? "api"
          : "token-plan";
      }
    }
  }

  function cancelEdit(): void {
    if (editSnapshot) settings.value = editSnapshot;
    editSnapshot = undefined;
    clearDraftKeys();
  }

  function resetCurrentEndpoint(): void {
    const preset = createDefaultVoiceTtsSettings().profiles.find(
      (profile) => profile.id === currentProfile.value.id
    );
    if (!preset) return;
    currentProfile.value.baseUrl = preset.baseUrl;
    currentProfile.value.model = preset.model;
    currentProfile.value.voice = preset.voice;
  }

  function removeCurrentKey(): void {
    keyDrafts[currentProfile.value.id] = "";
    clearKeys[currentProfile.value.id] = true;
  }

  function validateInput(input: VoiceTtsSettingsInput): string | null {
    if (
      input.localMirrorBaseUrl !== "" &&
      !isCleanHttpsUrl(input.localMirrorBaseUrl)
    )
      return t("enterAnHttpsMirrorWithoutCredentials");
    for (const profile of input.profiles) {
      if (profile.id === "official-site") continue;
      if (profile.id === "local-kokoro") {
        if (!profile.model || !profile.voice) return t("enterTheTtsVoice");
        continue;
      }
      if (profile.id === "openai-compatible") {
        if (
          !isCleanHttpsUrl(profile.baseUrl) &&
          !isLoopbackHttp(profile.baseUrl)
        )
          return t("enterLoopbackOrHttpsEndpoint");
      } else if (!isCleanHttpsUrl(profile.baseUrl)) {
        return t("enterAnHttpsEndpointWithoutCredentials");
      }
      if (!profile.model) return t("enterTheTtsModel");
      if (!profile.voice) return t("enterTheTtsVoice");
    }
    return null;
  }

  function buildInput(): VoiceTtsSettingsInput {
    return {
      activeProfileId: settings.value.activeProfileId,
      sitePriceVersion: settings.value.sitePriceVersion,
      editorButtonEnabled: settings.value.editorButtonEnabled,
      readSelectionOnly: settings.value.readSelectionOnly,
      speed: settings.value.speed,
      localMirrorBaseUrl: settings.value.localMirrorBaseUrl.trim(),
      localCustomDir: settings.value.localCustomDir,
      profiles: settings.value.profiles.map((profile) => ({
        id: profile.id,
        baseUrl: profile.baseUrl.trim(),
        model: profile.model.trim(),
        voice: profile.voice.trim(),
        ...(keyDrafts[profile.id]?.trim()
          ? { apiKey: keyDrafts[profile.id]!.trim() }
          : {}),
        ...(clearKeys[profile.id] ? { clearApiKey: true } : {})
      }))
    };
  }

  function ensureEditorToolbarReadAloud(): void {
    try {
      const store = useSettingsStore();
      const current = store.generalSettings;
      if (current.editorToolbar.visibility.readAloud) return;
      const next = {
        ...current,
        editorToolbar: {
          ...current.editorToolbar,
          visibility: {
            ...current.editorToolbar.visibility,
            readAloud: true
          }
        }
      };
      store.generalSettings = next;
      void deepwriteApi()
        ?.generalSettings.save(next)
        .then((snapshot) => {
          store.generalSettings = snapshot.settings;
        })
        .catch(() => undefined);
    } catch {
      // Settings store may be unavailable outside the app shell.
    }
  }

  async function persist(next: VoiceTtsSettings): Promise<boolean> {
    const api = voiceTtsApi();
    if (!api) return false;
    const input = toVoiceTtsSettingsInput(next);
    const validation = validateInput(input);
    if (validation) {
      context.notifications.warning(validation);
      return false;
    }
    const result = await api.saveSettings(input);
    applyVoiceTtsSettings(result);
    return true;
  }

  async function autoEnableEditorButton(): Promise<void> {
    if (
      settings.value.editorButtonEnabled ||
      settings.value.activeProfileId === "official-site"
    )
      return;
    const active = settings.value.profiles.find(
      (profile) => profile.id === settings.value.activeProfileId
    );
    if (!active || !isTtsProfileReady(active, localStatus.value)) return;
    const previous = settings.value.editorButtonEnabled;
    settings.value = { ...settings.value, editorButtonEnabled: true };
    try {
      if (!(await persist(settings.value))) {
        settings.value = { ...settings.value, editorButtonEnabled: previous };
        return;
      }
      ensureEditorToolbarReadAloud();
      context.notifications.info?.(t("editorButtonEnabledAutomatically"));
    } catch (error) {
      settings.value = { ...settings.value, editorButtonEnabled: previous };
      showError(error, t("failedToSaveTtsSettings"));
    }
  }

  async function save(silent = false): Promise<boolean> {
    const api = voiceTtsApi();
    if (!api || !loaded.value || saving.value) return false;
    const input = buildInput();
    const validation = validateInput(input);
    if (validation) {
      context.notifications.warning(validation);
      return false;
    }
    saving.value = true;
    try {
      const result = await api.saveSettings(input);
      applyVoiceTtsSettings(result);
      editSnapshot = undefined;
      clearDraftKeys();
      if (!silent) context.notifications.success(t("ttsSettingsSaved"));
      if (!silent) await autoEnableEditorButton();
      return true;
    } catch (error) {
      showError(error, t("failedToSaveTtsSettings"));
      return false;
    } finally {
      saving.value = false;
    }
  }

  async function updateSettings(
    patch: Partial<VoiceTtsSettings>,
    failureMessage = t("failedToSaveTtsSettings")
  ): Promise<boolean> {
    const previous = settings.value;
    const next = { ...settings.value, ...patch };
    settings.value = next;
    try {
      if (await persist(next)) return true;
    } catch (error) {
      showError(error, failureMessage);
    }
    settings.value = previous;
    return false;
  }

  async function setActiveProfile(
    profileId: VoiceTtsProfileId,
    sitePriceVersion?: string
  ): Promise<void> {
    if (profileId === "official-site") {
      if (sitePriceVersion)
        await updateSettings({ activeProfileId: profileId, sitePriceVersion });
      return;
    }
    if (settings.value.activeProfileId === profileId) return;
    await updateSettings({ activeProfileId: profileId });
  }

  async function setSiteVoice(voice: string): Promise<void> {
    if (voice !== "stella" && voice !== "tide") return;
    const profiles = settings.value.profiles.map((profile) =>
      profile.id === "official-site" ? { ...profile, voice } : profile
    );
    await updateSettings({ profiles });
  }

  async function setEditorButtonEnabled(enabled: boolean): Promise<void> {
    if (enabled) ensureEditorToolbarReadAloud();
    await updateSettings({ editorButtonEnabled: enabled });
  }

  async function setReadSelectionOnly(enabled: boolean): Promise<void> {
    await updateSettings({ readSelectionOnly: enabled });
  }

  async function setSpeed(speed: number): Promise<void> {
    if (settings.value.speed === speed) return;
    await updateSettings({ speed });
  }

  async function setLocalVoice(voice: string): Promise<void> {
    if (!voice.trim() || localProfile.value.voice === voice) return;
    const profiles = settings.value.profiles.map((profile) =>
      profile.id === "local-kokoro" ? { ...profile, voice } : profile
    );
    await updateSettings({ profiles });
  }

  async function setLocalMirrorBaseUrl(value: string): Promise<void> {
    const normalized = value.trim();
    if (settings.value.localMirrorBaseUrl === normalized) return;
    await updateSettings({ localMirrorBaseUrl: normalized });
  }

  async function installLocal(): Promise<void> {
    const api = voiceTtsApi();
    if (!api || installing.value) return;
    installPending.value = true;
    const mirrorBaseUrl = settings.value.localMirrorBaseUrl.trim();
    try {
      const status = await api.installLocal(
        mirrorBaseUrl ? { mirrorBaseUrl } : {}
      );
      applyVoiceTtsLocalStatus(status);
      if (status.state === "installed") {
        context.notifications.success(t("localInstallCompleted"));
        const active = settings.value.profiles.find(
          (profile) => profile.id === settings.value.activeProfileId
        );
        if (
          !active ||
          (active.id !== "official-site" && !isTtsProfileReady(active, status))
        ) {
          await setActiveProfile("local-kokoro");
        }
        await autoEnableEditorButton();
      } else if (status.state === "error") {
        context.notifications.error(
          status.errorMessage || t("localInstallFailed")
        );
      }
    } catch (error) {
      showError(error, t("localInstallFailed"));
    } finally {
      installPending.value = false;
    }
  }

  async function cancelLocalInstall(): Promise<void> {
    const api = voiceTtsApi();
    if (!api) return;
    try {
      const status = await api.cancelLocalInstall();
      applyVoiceTtsLocalStatus(status);
      context.notifications.info?.(t("localInstallCanceled"));
    } catch (error) {
      showError(error, t("localInstallFailed"));
    }
  }

  async function uninstallLocal(): Promise<void> {
    const api = voiceTtsApi();
    if (!api) return;
    try {
      const status = await api.uninstallLocal();
      applyVoiceTtsLocalStatus(status);
      context.notifications.success(t("localUninstalled"));
    } catch (error) {
      showError(error, t("localInstallFailed"));
    }
  }

  async function chooseLocalDirectory(): Promise<void> {
    const api = voiceTtsApi();
    if (!api) return;
    try {
      const status = await api.chooseLocalDirectory();
      if (!status) return;
      applyVoiceTtsLocalStatus(status);
      await state.reload();
      context.notifications.success(t("localDirectorySelected"));
    } catch (error) {
      showError(error, t("localInstallFailed"));
    }
  }

  async function useLocalProfile(): Promise<void> {
    await setActiveProfile("local-kokoro");
  }

  function dispose(): void {
    if (editSnapshot) {
      settings.value = editSnapshot;
      editSnapshot = undefined;
    }
    clearDraftKeys();
  }

  return {
    settings,
    localStatus,
    loaded,
    loading,
    saving,
    installing,
    disabled,
    currentProfile,
    localProfile,
    provider,
    accessMode,
    apiKey,
    keyConfigured,
    beginEdit,
    cancelEdit,
    resetCurrentEndpoint,
    removeCurrentKey,
    save,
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
    useLocalProfile,
    dispose
  };
}
