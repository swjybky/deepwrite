export default {
  provider: "Provider",
  accessMode: "Access mode",
  providerMimo: "Xiaomi MiMo",
  providerAliyun: "Alibaba Qwen",
  providerDeepSeek: "DeepSeek",
  providerOpenAICompatible: "OpenAI-compatible streaming",
  accessTokenPlan: "Token Plan",
  accessApi: "Open platform · Pay as you go",
  profileMimoTokenPlan: "MiMo · Token Plan",
  profileMimoApi: "MiMo · Open platform",
  profileAliyunTokenPlan: "Qwen · Token Plan",
  profileAliyunApi: "Qwen · Open platform",
  profileDeepSeekApi: "DeepSeek · Open platform",
  profileOfficialSite: "Official site · DeepSeek",
  missingSiteKey: "Set a key in Official site first",
  confirmPrice: "Confirm price",
  siteTest: "Previews are billed at the official site rate.",
  profileOpenAICompatible: "OpenAI-compatible streaming",
  profileLocalKokoro: "Local Kokoro · Offline streaming",
  voiceDeepSeekStella: "Stella · Female (stella)",
  voiceDeepSeekTide: "Tide · Male (tide)",
  voiceZf001: "Chinese female · Xiaoyou (zf_001)",
  voiceZf002: "Chinese female · Chenlu (zf_002)",
  voiceZf008: "Chinese female · Qingyun (zf_008)",
  voiceZm001: "Chinese male · Chenwen (zm_001)",
  voiceZm008: "Chinese male · Wenrun (zm_008)",
  voiceAfHeart: "English Female · Heart (af_heart)",
  voiceBfEmma: "British Female · Emma (bf_emma)",
  customVoice: "Custom voice",
  ttsModelConfiguration: "Read-aloud model",
  modelSettings: "Model settings",
  currentTtsModel: "Current read-aloud model",
  noReadAloudModelConfigured:
    "Add a read-aloud service or install the local offline voice to stream your manuscript aloud",
  currentTtsModelConfiguration: "Current read-aloud model configuration",
  manageServiceKeysEndpointsAndVoices:
    "Manage service keys, endpoints, and read-aloud voices",
  edit: "Edit",
  addConfiguration: "Add configuration",
  saveAndUseTts: "Save and use {arg0}",
  cancel: "Cancel",
  saving: "Saving…",
  saveSettings: "Save settings",
  loading: "Loading…",
  reload: "Reload",
  readingIsOnlyAvailableInDesktopApp:
    "Read aloud is only available in the desktop app.",
  playbackSpeed: "Playback speed",
  choosePlaybackSpeedChangesApplyImmediately:
    "Choose a read-aloud speed. Manuscripts and the preview apply it immediately.",
  playbackSpeedLabel: "Read-aloud speed",
  ttsProvider: "Read-aloud provider",
  selectReadAloudService: "Select a read-aloud service",
  ttsAccessMode: "Read-aloud access mode",
  tokenPlanAndOpenPlatformSettingsAreSavedSeparately:
    "Token Plan and Open Platform settings are saved separately",
  keySavedLeaveBlankToKeep: "Key saved. Leave blank to keep it",
  keyNotConfigured: "No key configured",
  leaveBlankToKeepExistingKey: "Leave blank to keep the existing key",
  enterAPIKey: "Enter API key",
  apiKeyOptionalForLoopback:
    "Local OpenAI-compatible servers usually need no key. Leave this blank, or enter any token the server requires.",
  savedKey: "Saved key",
  savedKeysAreNotDisplayedSaveSettingsAfterRemoving:
    "Saved keys are never shown. Save settings after removing one.",
  removeKey: "Remove key",
  ttsEndpoint: "Endpoint",
  ttsEndpointHint: "HTTPS endpoint for the read-aloud service",
  loopbackEndpointHint:
    "Local OpenAI-compatible streaming servers at http://127.0.0.1 or http://localhost are also supported",
  ttsModel: "Read-aloud model",
  availableTtsModelsDependOnTheProvider:
    "Available models depend on what the provider supports",
  voicePreset: "Voice",
  chooseVoicePreset: "Choose a read-aloud voice",
  customVoiceHint:
    "Enter any voice ID the provider supports, such as a custom cloned voice name",
  customVoicePlaceholder: "Enter voice ID",
  defaultSettings: "Defaults",
  restoreTheDefaultEndpointModelAndVoice:
    "Restore the default endpoint, model, and voice for this access mode",
  restoreDefaults: "Restore defaults",
  localInstallerTitle: "Local streaming voice engine",
  localInstallerSubtitle:
    "Sherpa-ONNX + Kokoro bilingual offline streaming TTS · 24 kHz · 103 voices",
  localInstallerDescription:
    "Install once to read aloud without a network connection. Audio stays entirely on this device. The first install downloads the runtime and model files.",
  localStatusNotInstalled: "Not installed",
  localStatusInstalling: "Installing {percent}%",
  localStatusInstalled: "Ready · Offline streaming",
  localStatusFailed: "Install failed",
  localStatusPlatformUnsupported:
    "Local streaming voice is not supported on this system",
  localPlatformUnsupportedHint:
    "Local streaming voice supports Windows, macOS, and Linux desktop builds.",
  localSpeakerVoice: "Voice",
  localSpeakerHint:
    "103 built-in Chinese and English voices, or a custom SID from 0–102",
  customSpeakerSid: "Custom SID",
  customSpeakerSidHint: "Enter a whole number from 0 to 102",
  customSpeakerSidInvalid: "Enter a whole-number SID between 0 and 102.",
  localMirrorBaseUrl: "Download mirror (optional)",
  localMirrorPlaceholder: "https://gh-proxy.org",
  localMirrorHint:
    "If downloads are slow in mainland China, enter an available GitHub mirror to speed up the runtime and model download.",
  installLocalTts: "Install local streaming voice",
  importLocalDirectory: "Import local folder",
  cancelInstall: "Cancel installation",
  uninstallLocal: "Remove installation",
  changeDirectory: "Change folder",
  setAsActiveTts: "Use as current read-aloud model",
  currentlyActive: "Currently in use",
  installPhaseDownloadingRuntime: "Downloading runtime",
  installPhaseExtractingRuntime: "Extracting runtime",
  installPhaseDownloadingModel: "Downloading voice model",
  installPhaseExtractingModel: "Extracting voice model",
  installPhaseVerifying: "Verifying files",
  installProgressDetail: "{phase} · {percent}%",
  installProgressBytes: "{done} / {total}",
  installDirectory: "Install folder",
  editorButtonSection: "Manuscript read-aloud button",
  enableEditorReadAloudButton:
    "Show the dynamic read-aloud button in the editor",
  enableEditorReadAloudButtonHint:
    "Add a read-aloud control to the manuscript toolbar. Click it to stream the current text aloud.",
  readSelectionOnly: "Read only the selected text when a selection exists",
  readSelectionOnlyHint: "When off, the full manuscript is always read aloud",
  streamingTest: "Streaming read-aloud preview",
  streamingTestHint:
    "Edit the sample below and preview cloud or local streaming read-aloud instantly",
  ttsTestTextLabel: "Preview text",
  sampleText:
    "Night settles over the desk, and every sentence glows like a small lamp, lighting the long story one line at a time. May each reading give the words their warmth again.",
  ttsSettingsSaved: "Read-aloud settings saved.",
  failedToReadTtsSettings:
    "Failed to read read-aloud settings. Please try again.",
  failedToSaveTtsSettings:
    "Failed to save read-aloud settings. Please try again.",
  enterAnHttpsEndpointWithoutCredentials:
    "Enter an HTTPS endpoint without credentials, query parameters, or fragments.",
  enterLoopbackOrHttpsEndpoint:
    "Enter an HTTPS URL, or a local http://127.0.0.1 or http://localhost URL.",
  enterTheTtsModel: "Enter the read-aloud model.",
  enterTheTtsVoice: "Enter the read-aloud voice.",
  enterAnHttpsMirrorWithoutCredentials:
    "Enter an HTTPS mirror URL without credentials, query parameters, or fragments.",
  editorButtonEnabledAutomatically:
    "The manuscript read-aloud button was enabled automatically. You can turn it off anytime in Settings → Custom models → Read aloud.",
  localInstallCompleted:
    "Local streaming voice is installed and ready for offline reading.",
  localInstallFailed:
    "Local streaming voice installation failed. Please try again.",
  localUninstalled: "Local streaming voice files were removed.",
  localInstallCanceled: "Local streaming voice installation canceled.",
  localDirectorySelected: "The local voice folder was updated."
};
