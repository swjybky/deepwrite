import {
  type BodyTextFormatChange,
  type DeepWriteApi,
  type EditorToolbarSettings,
  type GeneralPermissionMode,
  type GeneralSettings,
  type MoreFeaturesSettings,
  type TextViewMode,
  type WorkspacePaneLayout
} from "@deepwrite/contracts";
import {
  EDITOR_TOOLBAR_AI_PROMPT_CONTENT_MAX_LENGTH,
  EDITOR_TOOLBAR_AI_PROMPT_MAX_ITEMS,
  EDITOR_TOOLBAR_AI_PROMPT_NAME_MAX_LENGTH,
  MORE_FEATURE_IDS,
  createDefaultEditorToolbarVisibility,
  createDefaultGeneralSettings,
  createDefaultMoreFeaturesSettings,
  maxTextAttachmentCharactersForBudget,
  normalizeEditorToolbarVisibility,
  resolveEffectiveTextViewMode
} from "@deepwrite/contracts/renderer";
import { isRecord } from "@deepwrite/shared";
import type { Ref } from "vue";
import {
  createScopedTranslator,
  ensureLocaleLoaded,
  isMessageCatalogLoaded,
  locale,
  resolveAppLocale,
  setAppLanguage
} from "../i18n";
import { takeInitialGeneralSettings } from "../i18n/bootstrap";
import { saveGeneralPreferences } from "../utils/generalPreferences";
import { formatError } from "../i18n/errors";
import { createSidebarControl, type SidebarPatch } from "./sidebarControl";
import { antigravityT } from "./antigravityLabels";

const t = createScopedTranslator("foundation");

type GeneralSettingsApi = Pick<
  DeepWriteApi["generalSettings"],
  "list" | "save"
>;

export interface GeneralSettingsNotifications {
  warning(message: string): void;
}

export interface GeneralSettingsDocumentRoot {
  lang: string;
  dataset: DOMStringMap;
}

export interface GeneralSettingsCoordinatorOptions {
  settings: Ref<GeneralSettings>;
  autoSaveEnabled: Ref<boolean>;
  api(): GeneralSettingsApi | undefined;
  publishLoaded(settings: GeneralSettings): void;
  legacyAutoSave: boolean;
  storage: Storage;
  documentRoot: GeneralSettingsDocumentRoot;
  browserLanguage(): string;
  applyApprovalMode(permissionMode: GeneralPermissionMode): void;
  scheduleDirtyAutoSave(): void;
  cancelAutoSave(): void;
  resumeAutomaticAgentEdits(): void;
  notifications: GeneralSettingsNotifications;
}

function parseEditorToolbarSettings(
  value: unknown,
  preferredMode: TextViewMode = "edit"
): EditorToolbarSettings {
  if (!isRecord(value)) {
    throw new Error("Invalid editor toolbar settings.");
  }
  const defaults = createDefaultEditorToolbarVisibility();
  const rawVisibility = value.visibility;
  const visibility =
    rawVisibility === undefined
      ? defaults
      : (() => {
          if (!isRecord(rawVisibility)) {
            throw new Error("Invalid editor toolbar visibility.");
          }
          const next = { ...defaults };
          for (const key of Object.keys(defaults) as Array<
            keyof typeof defaults
          >) {
            const flag = rawVisibility[key];
            if (flag === undefined) continue;
            if (typeof flag !== "boolean") {
              throw new Error(`Invalid editor toolbar visibility flag: ${key}`);
            }
            next[key] = flag;
          }
          return next;
        })();
  const rawPrompts = value.aiPrompts;
  const aiPrompts =
    rawPrompts === undefined
      ? []
      : (() => {
          if (
            !Array.isArray(rawPrompts) ||
            rawPrompts.length > EDITOR_TOOLBAR_AI_PROMPT_MAX_ITEMS
          ) {
            throw new Error("Invalid editor toolbar AI prompts.");
          }
          const seen = new Set<string>();
          return rawPrompts.map((item) => {
            if (!isRecord(item)) {
              throw new Error("Invalid editor toolbar AI prompt.");
            }
            const id = typeof item.id === "string" ? item.id.trim() : "";
            const name = typeof item.name === "string" ? item.name.trim() : "";
            const prompt =
              typeof item.prompt === "string" ? item.prompt.trim() : "";
            const mode: "send" | "fill" =
              item.mode === undefined
                ? "send"
                : item.mode === "send" || item.mode === "fill"
                  ? item.mode
                  : (() => {
                      throw new Error("Invalid editor toolbar AI prompt.");
                    })();
            if (
              !id ||
              id.length > 120 ||
              !name ||
              name.length > EDITOR_TOOLBAR_AI_PROMPT_NAME_MAX_LENGTH ||
              !prompt ||
              prompt.length > EDITOR_TOOLBAR_AI_PROMPT_CONTENT_MAX_LENGTH ||
              seen.has(id)
            ) {
              throw new Error("Invalid editor toolbar AI prompt.");
            }
            seen.add(id);
            return { id, name, prompt, mode };
          });
        })();
  return {
    visibility: normalizeEditorToolbarVisibility(visibility, preferredMode),
    aiPrompts
  };
}

function parseMoreFeaturesSettings(value: unknown): MoreFeaturesSettings {
  if (!Array.isArray(value) || value.length > MORE_FEATURE_IDS.length) {
    throw new Error("Invalid more features settings.");
  }
  const allowed = new Set<string>(MORE_FEATURE_IDS);
  const configured = new Set<string>();
  const preferences: MoreFeaturesSettings = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      typeof item.id !== "string" ||
      !allowed.has(item.id) ||
      typeof item.visible !== "boolean" ||
      configured.has(item.id)
    ) {
      throw new Error("Invalid more features preference.");
    }
    configured.add(item.id);
    preferences.push({
      id: item.id as MoreFeaturesSettings[number]["id"],
      visible: item.visible
    });
  }
  return [
    ...preferences,
    ...createDefaultMoreFeaturesSettings().filter(
      ({ id }) => !configured.has(id)
    )
  ];
}

function capTextAttachmentLimit(settings: GeneralSettings): GeneralSettings {
  return {
    ...settings,
    textAttachmentMaxCharacters: Math.min(
      settings.textAttachmentMaxCharacters,
      maxTextAttachmentCharactersForBudget(
        settings.contextCompaction.budgetTokens
      )
    )
  };
}

function normalizeTextViewSettings(settings: GeneralSettings): GeneralSettings {
  const visibility = normalizeEditorToolbarVisibility(
    settings.editorToolbar.visibility,
    settings.defaultTextViewMode
  );
  const defaultTextViewMode = resolveEffectiveTextViewMode(
    settings.defaultTextViewMode,
    visibility
  );
  if (
    defaultTextViewMode === settings.defaultTextViewMode &&
    visibility.edit === settings.editorToolbar.visibility.edit &&
    visibility.preview === settings.editorToolbar.visibility.preview
  ) {
    return settings;
  }
  return {
    ...settings,
    defaultTextViewMode,
    editorToolbar: {
      ...settings.editorToolbar,
      visibility
    }
  };
}

/** Owns general-setting initialization, serialized persistence, and side effects. */
export function useGeneralSettingsCoordinator(
  options: GeneralSettingsCoordinatorOptions
) {
  options.settings.value = {
    ...createDefaultGeneralSettings(),
    autoSave: options.legacyAutoSave
  };
  options.autoSaveEnabled.value = options.settings.value.autoSave;
  let saveChain: Promise<void> = Promise.resolve();
  let saveFailed = false;
  let disposed = false;
  let loading = false;
  let syncedWhileLoading: GeneralSettings | undefined;
  let saveRequestedWhileLoading = false;
  let localPatch: Partial<GeneralSettings> = {};
  let bodyTextPatch: Partial<GeneralSettings["bodyTextFormats"]> = {};
  let savedDefaultTextViewMode = options.settings.value.defaultTextViewMode;
  let savedEditorToolbar = options.settings.value.editorToolbar;
  let savedMoreFeatures = options.settings.value.moreFeatures;
  let savedSidebarVisibility = options.settings.value.sidebarVisibility;
  let sidebarPatch: Partial<GeneralSettings["sidebarVisibility"]> = {};
  let savedTaskNotification = options.settings.value.taskNotification;
  let savedVersionHistoryEnabled = options.settings.value.versionHistoryEnabled;
  let savedExperimentalAntigravity =
    options.settings.value.experimentalAntigravity;
  let savedExperimentalAntigravitySystemProxy =
    options.settings.value.experimentalAntigravitySystemProxy;
  let editorToolbarRevision = 0;
  let savedEditorToolbarRevision = 0;
  let moreFeaturesRevision = 0;
  let savedMoreFeaturesRevision = 0;
  let saveRevision = 0;

  let languageApplyToken = 0;

  function applyLanguage(language: GeneralSettings["language"]): void {
    const browserLocale = options.browserLanguage();
    const targetLocale = resolveAppLocale(language, browserLocale);
    const token = ++languageApplyToken;
    const commit = (): void => {
      if (disposed || token !== languageApplyToken) return;
      setAppLanguage(language, browserLocale);
      options.documentRoot.lang = locale.value;
      options.documentRoot.dataset.appLanguage = language;
    };
    if (isMessageCatalogLoaded(targetLocale)) {
      commit();
      return;
    }
    void ensureLocaleLoaded(targetLocale)
      .then(commit)
      .catch((error: unknown) => {
        console.error("Failed to load application language catalog.", error);
      });
  }

  function queueSave(): void {
    if (loading) {
      saveRequestedWhileLoading = true;
      return;
    }
    const api = options.api();
    if (!api || disposed) return;
    const snapshot = { ...options.settings.value };
    const toolbarRevision = editorToolbarRevision;
    const featureRevision = moreFeaturesRevision;
    const revision = ++saveRevision;
    const operation = saveChain
      .catch(() => undefined)
      .then(async () => {
        const saved = await api.save(snapshot);
        rememberSavedSettings(saved.settings);
        savedEditorToolbarRevision = toolbarRevision;
        savedMoreFeaturesRevision = featureRevision;
        if (toolbarRevision > 0 && revision === saveRevision) {
          applyLocalPatch({
            editorToolbar: savedEditorToolbar,
            defaultTextViewMode: savedDefaultTextViewMode
          });
        }
        if (featureRevision > 0 && revision === saveRevision) {
          applyLocalPatch({
            moreFeatures: savedMoreFeatures,
            sidebarVisibility: savedSidebarVisibility
          });
        }
        saveFailed = false;
        if (revision === saveRevision) {
          applyLocalPatch({
            taskNotification: savedTaskNotification,
            versionHistoryEnabled: savedVersionHistoryEnabled,
            experimentalAntigravity: savedExperimentalAntigravity,
            experimentalAntigravitySystemProxy:
              savedExperimentalAntigravitySystemProxy
          });
        }
      });
    saveChain = operation.catch(async (error: unknown) => {
      saveFailed = true;
      const antigravitySaveFailed =
        revision === saveRevision &&
        (snapshot.experimentalAntigravity !== savedExperimentalAntigravity ||
          snapshot.experimentalAntigravitySystemProxy !==
            savedExperimentalAntigravitySystemProxy);
      if (antigravitySaveFailed)
        applyLocalPatch({
          experimentalAntigravity: savedExperimentalAntigravity,
          experimentalAntigravitySystemProxy:
            savedExperimentalAntigravitySystemProxy
        });
      const versionSaveFailed =
        snapshot.versionHistoryEnabled !== savedVersionHistoryEnabled;
      if (versionSaveFailed && revision === saveRevision) {
        try {
          savedVersionHistoryEnabled = (await api.list()).settings
            .versionHistoryEnabled;
        } catch {
          // Keep the last acknowledged value if authority is unavailable.
        }
        if (revision === saveRevision) {
          applyLocalPatch({
            versionHistoryEnabled: savedVersionHistoryEnabled
          });
        }
      }
      const notificationSaveFailed =
        snapshot.taskNotification !== savedTaskNotification;
      if (notificationSaveFailed && revision === saveRevision) {
        // Main applies this switch only after saving. Re-read its authority,
        // falling back to the last acknowledged value if reading also fails.
        try {
          savedTaskNotification = (await api.list()).settings.taskNotification;
        } catch {
          // The last successful load/save remains the best known state.
        }
        if (revision === saveRevision) {
          applyLocalPatch({ taskNotification: savedTaskNotification });
        }
      }
      const restoredEditorToolbar =
        revision === saveRevision &&
        toolbarRevision > savedEditorToolbarRevision;
      if (restoredEditorToolbar) {
        applyLocalPatch({
          editorToolbar: savedEditorToolbar,
          defaultTextViewMode: savedDefaultTextViewMode
        });
        savedEditorToolbarRevision = toolbarRevision;
      }
      const restoredMoreFeatures =
        revision === saveRevision &&
        featureRevision > savedMoreFeaturesRevision;
      if (restoredMoreFeatures) {
        applyLocalPatch({
          moreFeatures: savedMoreFeatures,
          sidebarVisibility: savedSidebarVisibility
        });
        savedMoreFeaturesRevision = featureRevision;
      }
      options.notifications.warning(
        antigravitySaveFailed
          ? antigravityT("saveFailed")
          : error instanceof Error
            ? t(
                restoredEditorToolbar
                  ? "editorToolbarSaveFailedDetail"
                  : restoredMoreFeatures
                    ? "moreFeaturesSaveFailedDetail"
                    : notificationSaveFailed
                      ? "taskNotificationSaveFailedDetail"
                      : "saveFailedDetail",
                { message: error.message }
              )
            : t(
                restoredEditorToolbar
                  ? "editorToolbarSaveFailed"
                  : restoredMoreFeatures
                    ? "moreFeaturesSaveFailed"
                    : notificationSaveFailed
                      ? "taskNotificationSaveFailed"
                      : "saveFailed"
              )
      );
    });
  }

  function applyLocalPatch(patch: Partial<GeneralSettings>): void {
    localPatch = { ...localPatch, ...patch };
    const next = { ...options.settings.value, ...patch };
    const bounded =
      patch.contextCompaction !== undefined ||
      patch.textAttachmentMaxCharacters !== undefined
        ? capTextAttachmentLimit(next)
        : next;
    const normalized =
      patch.editorToolbar !== undefined ||
      patch.defaultTextViewMode !== undefined
        ? normalizeTextViewSettings(bounded)
        : bounded;
    if (patch.textAttachmentMaxCharacters !== undefined) {
      localPatch.textAttachmentMaxCharacters =
        normalized.textAttachmentMaxCharacters;
    }
    if (
      patch.defaultTextViewMode !== undefined ||
      normalized.defaultTextViewMode !== bounded.defaultTextViewMode
    ) {
      localPatch.defaultTextViewMode = normalized.defaultTextViewMode;
    }
    if (
      patch.editorToolbar !== undefined ||
      normalized.editorToolbar !== bounded.editorToolbar
    ) {
      localPatch.editorToolbar = normalized.editorToolbar;
    }
    options.settings.value = normalized;
  }

  function rememberSavedSettings(settings: GeneralSettings): void {
    savedDefaultTextViewMode = settings.defaultTextViewMode;
    savedEditorToolbar = settings.editorToolbar;
    savedMoreFeatures = settings.moreFeatures;
    savedSidebarVisibility = settings.sidebarVisibility;
    savedTaskNotification = settings.taskNotification;
    savedVersionHistoryEnabled = settings.versionHistoryEnabled;
    savedExperimentalAntigravity = settings.experimentalAntigravity;
    savedExperimentalAntigravitySystemProxy =
      settings.experimentalAntigravitySystemProxy;
  }

  function publishSettings(settings: GeneralSettings): void {
    options.settings.value = settings;
    options.autoSaveEnabled.value = settings.autoSave;
    options.publishLoaded(settings);
    applyLanguage(settings.language);
    options.applyApprovalMode(settings.permissionMode);
  }

  function syncGeneralSettings(settings: GeneralSettings): void {
    if (disposed) return;
    if (loading) {
      syncedWhileLoading = settings;
      return;
    }
    rememberSavedSettings(settings);
    publishSettings(settings);
  }

  async function load(): Promise<void> {
    const api = options.api();
    if (!api) {
      applyLanguage(options.settings.value.language);
      options.applyApprovalMode(options.settings.value.permissionMode);
      options.publishLoaded(options.settings.value);
      return;
    }
    loading = true;
    try {
      const snapshot = takeInitialGeneralSettings() ?? (await api.list());
      const shouldPersistLegacyAutoSave =
        !syncedWhileLoading && !snapshot.persisted && options.legacyAutoSave;
      const settings =
        syncedWhileLoading ??
        (shouldPersistLegacyAutoSave
          ? { ...snapshot.settings, autoSave: true }
          : snapshot.settings);
      syncedWhileLoading = undefined;
      rememberSavedSettings(settings);
      if (disposed) {
        loading = false;
        return;
      }
      const effectiveSettings = normalizeTextViewSettings(
        capTextAttachmentLimit({
          ...settings,
          ...localPatch,
          sidebarVisibility: { ...settings.sidebarVisibility, ...sidebarPatch },
          bodyTextFormats: { ...settings.bodyTextFormats, ...bodyTextPatch }
        })
      );
      const shouldSave =
        shouldPersistLegacyAutoSave || saveRequestedWhileLoading;
      loading = false;
      saveRequestedWhileLoading = false;
      localPatch = {};
      bodyTextPatch = {};
      sidebarPatch = {};
      publishSettings(effectiveSettings);
      if (shouldSave) queueSave();
    } catch (error: unknown) {
      loading = false;
      const shouldSave = saveRequestedWhileLoading;
      saveRequestedWhileLoading = false;
      if (disposed) return;
      applyLanguage(options.settings.value.language);
      options.applyApprovalMode(options.settings.value.permissionMode);
      options.notifications.warning(formatError(error, t("loadFailed")));
      options.publishLoaded(options.settings.value);
      if (shouldSave) queueSave();
    }
  }

  function updatePermissionMode(permissionMode: GeneralPermissionMode): void {
    applyLocalPatch({ permissionMode });
    options.applyApprovalMode(permissionMode);
    queueSave();
    if (permissionMode === "auto-approve") {
      queueMicrotask(() => {
        if (!disposed) options.resumeAutomaticAgentEdits();
      });
    }
  }

  function updateAutoSave(enabled: boolean): void {
    options.autoSaveEnabled.value = enabled;
    applyLocalPatch({ autoSave: enabled });
    if (!saveGeneralPreferences(options.storage, { autoSave: enabled })) {
      options.notifications.warning(t("autoSaveFailed"));
    }
    queueSave();
    if (enabled) options.scheduleDirtyAutoSave();
    else options.cancelAutoSave();
  }

  function updateVersionHistoryEnabled(enabled: boolean): void {
    applyLocalPatch({ versionHistoryEnabled: enabled });
    queueSave();
  }

  function updateLanguage(language: GeneralSettings["language"]): void {
    applyLocalPatch({ language });
    applyLanguage(language);
    queueSave();
  }

  function updateShowInMenuBar(enabled: boolean): void {
    applyLocalPatch({ showInMenuBar: enabled });
    queueSave();
  }

  function updateExternalControlEnabled(enabled: boolean): void {
    applyLocalPatch({ externalControlEnabled: enabled });
    queueSave();
  }

  function updateExperimentalAntigravity(enabled: boolean): void {
    applyLocalPatch({ experimentalAntigravity: enabled });
    queueSave();
  }

  function updateExperimentalAntigravitySystemProxy(enabled: boolean): void {
    applyLocalPatch({ experimentalAntigravitySystemProxy: enabled });
    queueSave();
  }

  function updateExperimentalDwPreset(enabled: boolean): void {
    applyLocalPatch({ experimentalDwPreset: enabled });
    queueSave();
  }

  function updateDefaultExternalAgent(
    defaultExternalAgent: GeneralSettings["defaultExternalAgent"]
  ): void {
    applyLocalPatch({ defaultExternalAgent });
    queueSave();
  }

  function updateTaskNotification(enabled: boolean): void {
    applyLocalPatch({ taskNotification: enabled });
    queueSave();
  }

  function updateUseNetworkProxy(enabled: boolean): void {
    applyLocalPatch({ useNetworkProxy: enabled });
    queueSave();
  }

  function updateShowContextUsage(enabled: boolean): void {
    applyLocalPatch({ showContextUsage: enabled });
    queueSave();
  }

  function updateTextAttachmentMaxCharacters(value: number): void {
    applyLocalPatch({ textAttachmentMaxCharacters: value });
    queueSave();
  }

  function updateContextCompaction(
    contextCompaction: GeneralSettings["contextCompaction"]
  ): void {
    applyLocalPatch({ contextCompaction });
    queueSave();
  }

  function updateWorkspacePaneLayout(layout: WorkspacePaneLayout): void {
    applyLocalPatch({ workspacePaneLayout: layout });
    queueSave();
  }

  function updateDefaultTextViewMode(mode: TextViewMode): void {
    applyLocalPatch({ defaultTextViewMode: mode });
    queueSave();
  }

  function updateBodyTextFormat({ kind, format }: BodyTextFormatChange): void {
    bodyTextPatch = { ...bodyTextPatch, [kind]: format };
    applyLocalPatch({
      bodyTextFormats: {
        ...options.settings.value.bodyTextFormats,
        [kind]: format
      }
    });
    queueSave();
  }

  function updateEditorToolbar(editorToolbar: EditorToolbarSettings): void {
    editorToolbarRevision += 1;
    applyLocalPatch({
      editorToolbar: parseEditorToolbarSettings(
        editorToolbar,
        options.settings.value.defaultTextViewMode
      )
    });
    queueSave();
  }

  function updateSidebarSettings({
    sidebarVisibility,
    moreFeatures
  }: SidebarPatch): void {
    moreFeaturesRevision += 1;
    if (sidebarVisibility)
      sidebarPatch = { ...sidebarPatch, ...sidebarVisibility };
    applyLocalPatch({
      ...(sidebarVisibility && {
        sidebarVisibility: {
          ...options.settings.value.sidebarVisibility,
          ...sidebarVisibility
        }
      }),
      ...(moreFeatures && {
        moreFeatures: parseMoreFeaturesSettings(moreFeatures)
      })
    });
    queueSave();
  }

  async function drain(input: { strict?: boolean } = {}): Promise<void> {
    if (input.strict && loading) {
      throw new Error(t("settingsStillLoading"));
    }
    if (input.strict && saveFailed) queueSave();
    let pending: Promise<void>;
    do {
      pending = saveChain;
      await pending;
    } while (pending !== saveChain);
    if (input.strict && saveFailed) {
      throw new Error(t("settingsNotSaved"));
    }
  }

  async function dispose(): Promise<void> {
    if (disposed) return;
    disposed = true;
    await drain();
  }

  return {
    applyLanguage,
    syncGeneralSettings,
    dispose,
    drain,
    load,
    /** Plain preferences: one binding keeps new settings out of the shell. */
    generalSwitchEvents: {
      updateVersionHistoryEnabled,
      updateExternalControlEnabled,
      updateExperimentalAntigravity,
      updateExperimentalAntigravitySystemProxy,
      updateExperimentalDwPreset,
      updateDefaultExternalAgent,
      updateShowInMenuBar,
      updateTaskNotification
    },
    updateAutoSave,
    updateDefaultTextViewMode,
    updateBodyTextFormat,
    updateEditorToolbar,
    updateMoreFeatures: (moreFeatures: MoreFeaturesSettings) =>
      updateSidebarSettings({ moreFeatures }),
    sidebar: createSidebarControl(options.settings, updateSidebarSettings),
    updateLanguage,
    updatePermissionMode,
    updateShowContextUsage,
    updateTextAttachmentMaxCharacters,
    updateContextCompaction,
    updateShowInMenuBar,
    updateExternalControlEnabled,
    updateTaskNotification,
    updateUseNetworkProxy,
    updateWorkspacePaneLayout
  };
}
