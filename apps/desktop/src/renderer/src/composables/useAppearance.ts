import { detachedKey } from "./detachedKey";
import { t } from "../i18n";
import {
  computed,
  effectScope,
  nextTick,
  reactive,
  readonly,
  watch
} from "vue";
import {
  APPEARANCE_FONT_SIZE_LIMITS,
  createDefaultAppearanceSettings,
  isAppearanceCustomFontId,
  type AppearanceColorScheme,
  type AppearanceEditorFontSelection,
  type AppearanceMode,
  type AppearanceSettings,
  type AppearanceThemeConfig,
  type AppearanceUiFontSelection
} from "@deepwrite/contracts/renderer";
import { isRecord } from "@deepwrite/shared";
import {
  applyAppearanceThemeToDocument,
  defaultAppearanceTheme,
  FONT_SIZE_LIMITS,
  sanitizeAppearanceTheme,
  serializeAppearanceThemeFile,
  themePresets,
  type ThemePreset
} from "./appearanceThemeRuntime";
import {
  ensureAppearanceFontLoaded,
  hydrateAppearanceFontCatalog
} from "./useAppearanceFonts";
import { deepwriteApi } from "../api/deepwrite";
import { uiStorage } from "../utils/uiStorage";

export type { AppearanceMode };
export type ColorScheme = AppearanceColorScheme;
export type ThemeConfig = AppearanceThemeConfig;
export { FONT_SIZE_LIMITS, themePresets };
export { parseAppearanceThemeFile as parseThemeFile } from "./appearanceThemeRuntime";
export type { ThemePreset };

interface AppearanceState {
  startupWindowSize?: AppearanceSettings["startupWindowSize"];
  mode: AppearanceMode;
  systemScheme: ColorScheme;
  light: ThemeConfig;
  dark: ThemeConfig;
  uiFontFamily: AppearanceUiFontSelection;
  editorFontFamily: AppearanceEditorFontSelection;
}

const LEGACY_STORAGE_KEY = "deepwrite.appearance.v1";
const PERSIST_DEBOUNCE_MS = 300;
let uiFontSelectionIntent = 0;
let editorFontSelectionIntent = 0;

const UI_FONT_FAMILIES = new Set<string>(["system", "sans", "yuan"]);
const EDITOR_FONT_FAMILIES = new Set<string>([
  "song",
  "kai",
  "fangsong",
  "sans",
  "yuan"
]);
const HEX_COLOR_PATTERN = /^#[\da-f]{6}$/iu;

function parseUiFontSelection(
  value: unknown
): AppearanceUiFontSelection | undefined {
  if (typeof value !== "string") return undefined;
  if (UI_FONT_FAMILIES.has(value) || isAppearanceCustomFontId(value)) {
    return value as AppearanceUiFontSelection;
  }
  return undefined;
}

function parseEditorFontSelection(
  value: unknown
): AppearanceEditorFontSelection | undefined {
  if (typeof value !== "string") return undefined;
  if (EDITOR_FONT_FAMILIES.has(value) || isAppearanceCustomFontId(value)) {
    return value as AppearanceEditorFontSelection;
  }
  return undefined;
}

function parseHexColor(value: unknown): string | undefined {
  return typeof value === "string" && HEX_COLOR_PATTERN.test(value)
    ? value.toUpperCase()
    : undefined;
}

function parseFontSize(
  value: unknown,
  limits: { min: number; max: number }
): number | undefined {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < limits.min ||
    value > limits.max
  ) {
    return undefined;
  }
  return Math.round(value * 2) / 2;
}

function parseThemeConfig(value: unknown): AppearanceThemeConfig | undefined {
  if (!isRecord(value)) return undefined;
  const preset = typeof value.preset === "string" ? value.preset.trim() : "";
  const accent = parseHexColor(value.accent);
  const background = parseHexColor(value.background);
  const foreground = parseHexColor(value.foreground);
  const uiFontSize = parseFontSize(
    value.uiFontSize,
    APPEARANCE_FONT_SIZE_LIMITS.uiFontSize
  );
  const editorFontSize =
    value.editorFontSize === undefined
      ? 15
      : parseFontSize(
          value.editorFontSize,
          APPEARANCE_FONT_SIZE_LIMITS.editorFontSize
        );
  const codeFontSize = parseFontSize(
    value.codeFontSize,
    APPEARANCE_FONT_SIZE_LIMITS.codeFontSize
  );
  if (
    !preset ||
    !accent ||
    !background ||
    !foreground ||
    uiFontSize === undefined ||
    editorFontSize === undefined ||
    codeFontSize === undefined ||
    typeof value.translucentSidebar !== "boolean"
  ) {
    return undefined;
  }
  return {
    preset,
    accent,
    background,
    foreground,
    uiFontSize,
    editorFontSize,
    codeFontSize,
    translucentSidebar: value.translucentSidebar
  };
}

function parseAppearanceSettings(
  value: unknown
): AppearanceSettings | undefined {
  if (!isRecord(value)) return undefined;
  if (
    value.mode !== "system" &&
    value.mode !== "light" &&
    value.mode !== "dark"
  ) {
    return undefined;
  }
  const light = parseThemeConfig(value.light);
  const dark = parseThemeConfig(value.dark);
  if (!light || !dark) return undefined;
  const defaults = createDefaultAppearanceSettings();
  const uiFontFamily =
    value.uiFontFamily === undefined
      ? defaults.uiFontFamily
      : parseUiFontSelection(value.uiFontFamily);
  const editorFontFamily =
    value.editorFontFamily === undefined
      ? defaults.editorFontFamily
      : parseEditorFontSelection(value.editorFontFamily);
  if (!uiFontFamily || !editorFontFamily) return undefined;
  let startupWindowSize: AppearanceSettings["startupWindowSize"];
  if (value.startupWindowSize === null) {
    startupWindowSize = null;
  } else if (value.startupWindowSize !== undefined) {
    if (
      !isRecord(value.startupWindowSize) ||
      typeof value.startupWindowSize.width !== "number" ||
      !Number.isInteger(value.startupWindowSize.width) ||
      value.startupWindowSize.width <= 0 ||
      value.startupWindowSize.width > 32768 ||
      typeof value.startupWindowSize.height !== "number" ||
      !Number.isInteger(value.startupWindowSize.height) ||
      value.startupWindowSize.height <= 0 ||
      value.startupWindowSize.height > 32768
    ) {
      return undefined;
    }
    startupWindowSize = {
      width: value.startupWindowSize.width,
      height: value.startupWindowSize.height
    };
  }
  return {
    ...(startupWindowSize !== undefined ? { startupWindowSize } : {}),
    mode: value.mode,
    light,
    dark,
    uiFontFamily,
    editorFontFamily
  };
}

function captureSettings(): AppearanceSettings {
  const parsed = parseAppearanceSettings({
    startupWindowSize: state.startupWindowSize,
    mode: state.mode,
    light: state.light,
    dark: state.dark,
    uiFontFamily: state.uiFontFamily,
    editorFontFamily: state.editorFontFamily
  });
  if (!parsed) throw new Error("Invalid appearance settings.");
  return parsed;
}

function applySettings(settings: AppearanceSettings): void {
  uiFontSelectionIntent += 1;
  editorFontSelectionIntent += 1;
  suppressPersist = true;
  state.startupWindowSize = settings.startupWindowSize;
  state.mode = settings.mode;
  state.uiFontFamily = settings.uiFontFamily;
  state.editorFontFamily = settings.editorFontFamily;
  Object.assign(state.light, settings.light);
  Object.assign(state.dark, settings.dark);
  suppressPersist = false;
  applyToDocument();
}

function readLegacyStoredState(systemScheme: ColorScheme): AppearanceState {
  const defaults = createDefaultAppearanceSettings();
  const fallback: AppearanceState = {
    mode: defaults.mode,
    systemScheme,
    light: defaults.light,
    dark: defaults.dark,
    uiFontFamily: defaults.uiFontFamily,
    editorFontFamily: defaults.editorFontFamily
  };
  try {
    const raw = uiStorage().getItem(LEGACY_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AppearanceSettings>;
    const settings = parseAppearanceSettings({
      startupWindowSize: parsed.startupWindowSize,
      mode: parsed.mode,
      light: parsed.light,
      dark: parsed.dark,
      uiFontFamily: parsed.uiFontFamily,
      editorFontFamily: parsed.editorFontFamily
    });
    if (settings) {
      return {
        startupWindowSize: settings.startupWindowSize,
        mode: settings.mode,
        systemScheme,
        light: settings.light,
        dark: settings.dark,
        uiFontFamily: settings.uiFontFamily,
        editorFontFamily: settings.editorFontFamily
      };
    }
    return {
      mode:
        parsed.mode === "light" ||
        parsed.mode === "dark" ||
        parsed.mode === "system"
          ? parsed.mode
          : fallback.mode,
      systemScheme,
      light: sanitizeAppearanceTheme(parsed.light, "light"),
      dark: sanitizeAppearanceTheme(parsed.dark, "dark"),
      uiFontFamily: sanitizeUiFontFamily(
        parsed.uiFontFamily,
        fallback.uiFontFamily
      ),
      editorFontFamily: sanitizeEditorFontFamily(
        parsed.editorFontFamily,
        fallback.editorFontFamily
      )
    };
  } catch {
    return fallback;
  }
}

function clearLegacyStorage(): void {
  try {
    uiStorage().removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // Ignore quota / privacy mode failures.
  }
}

function persistToLegacyStorage(): void {
  try {
    uiStorage().setItem(
      LEGACY_STORAGE_KEY,
      JSON.stringify({
        startupWindowSize: state.startupWindowSize,
        mode: state.mode,
        light: state.light,
        dark: state.dark,
        uiFontFamily: state.uiFontFamily,
        editorFontFamily: state.editorFontFamily
      })
    );
  } catch {
    // The live theme still works when storage is unavailable.
  }
}

const media = window.matchMedia("(prefers-color-scheme: dark)");
const state = reactive<AppearanceState>(
  readLegacyStoredState(media.matches ? "dark" : "light")
);
const resolvedScheme = computed<ColorScheme>(() =>
  state.mode === "system" ? state.systemScheme : state.mode
);
const activeTheme = computed(() => state[resolvedScheme.value]);
let initialized = false;
let hydrated = false;
let suppressPersist = false;
let pendingWindowSizeCapture = false;
let persistTimer: ReturnType<typeof setTimeout> | undefined;
let persistChain: Promise<void> = Promise.resolve();
let persistFailed = false;
let hydratePromise: Promise<void> | undefined;

function readWindowOuterSize(): { width: number; height: number } | null {
  if (typeof window === "undefined") return null;
  const width = Math.round(window.outerWidth || window.innerWidth || 0);
  const height = Math.round(window.outerHeight || window.innerHeight || 0);
  return width > 0 && height > 0 ? { width, height } : null;
}

function handleWindowResize(): void {
  if (!hydrated || state.startupWindowSize === null) return;
  const nextSize = readWindowOuterSize();
  if (nextSize) {
    state.startupWindowSize = nextSize;
  }
  pendingWindowSizeCapture = true;
  persist();
}

function applyToDocument(): void {
  applyAppearanceThemeToDocument({
    scheme: resolvedScheme.value,
    theme: activeTheme.value,
    uiFontFamily: state.uiFontFamily,
    editorFontFamily: state.editorFontFamily
  });
}

function queueDesktopPersist(
  settings: AppearanceSettings,
  captureCurrentWindowSize = false
): void {
  const api = deepwriteApi()?.appearance;
  if (!api) {
    persistToLegacyStorage();
    return;
  }
  persistChain = persistChain
    .catch(() => undefined)
    .then(async () => {
      const snapshot = captureCurrentWindowSize
        ? await api.save(settings, { captureCurrentWindowSize: true })
        : await api.save(settings);
      if (
        captureCurrentWindowSize &&
        persistTimer === undefined &&
        !pendingWindowSizeCapture &&
        state.startupWindowSize !== null &&
        snapshot?.settings?.startupWindowSize
      ) {
        state.startupWindowSize = snapshot.settings.startupWindowSize;
      }
      persistFailed = false;
      clearLegacyStorage();
    })
    .catch(() => {
      persistFailed = true;
      if (captureCurrentWindowSize && state.startupWindowSize !== null) {
        pendingWindowSizeCapture = true;
      }
      persistToLegacyStorage();
    });
}

function persist(): void {
  if (typeof window === "undefined") return;
  if (persistTimer !== undefined) {
    clearTimeout(persistTimer);
  }
  persistTimer = setTimeout(() => {
    persistTimer = undefined;
    if (typeof window === "undefined") return;
    const captureWindowSize = pendingWindowSizeCapture;
    pendingWindowSizeCapture = false;
    queueDesktopPersist(captureSettings(), captureWindowSize);
  }, PERSIST_DEBOUNCE_MS);
}

async function flush(): Promise<void> {
  await nextTick();
  if (persistTimer !== undefined || pendingWindowSizeCapture || persistFailed) {
    clearTimeout(persistTimer);
    persistTimer = undefined;
    const captureWindowSize = pendingWindowSizeCapture;
    pendingWindowSizeCapture = false;
    queueDesktopPersist(captureSettings(), captureWindowSize);
  }
  let pending: Promise<void>;
  do {
    pending = persistChain;
    await pending;
  } while (pending !== persistChain);
  if (persistFailed) {
    throw new Error(t("workspace.builtins.appearancePending"));
  }
}

async function normalizeLoadedFontSelections(
  settings: AppearanceSettings
): Promise<AppearanceSettings> {
  const defaults = createDefaultAppearanceSettings();
  let uiFontFamily = settings.uiFontFamily;
  let editorFontFamily = settings.editorFontFamily;

  if (isAppearanceCustomFontId(uiFontFamily)) {
    try {
      await ensureAppearanceFontLoaded(uiFontFamily);
    } catch {
      uiFontFamily = defaults.uiFontFamily;
    }
  }
  if (isAppearanceCustomFontId(editorFontFamily)) {
    try {
      await ensureAppearanceFontLoaded(editorFontFamily);
    } catch {
      editorFontFamily = defaults.editorFontFamily;
    }
  }
  const parsed = parseAppearanceSettings({
    ...settings,
    uiFontFamily,
    editorFontFamily
  });
  if (!parsed) throw new Error("Invalid appearance settings.");
  return parsed;
}

function fontSelectionsChanged(
  before: AppearanceSettings,
  after: AppearanceSettings
): boolean {
  return (
    before.uiFontFamily !== after.uiFontFamily ||
    before.editorFontFamily !== after.editorFontFamily
  );
}

async function applyHydratedSettings(
  settings: AppearanceSettings,
  persistRepair = false
): Promise<void> {
  const normalized = await normalizeLoadedFontSelections(settings);
  applySettings(normalized);
  if (persistRepair && fontSelectionsChanged(settings, normalized)) {
    await deepwriteApi()?.appearance.save(normalized);
  }
}

async function applyDesktopSettings(
  settings: AppearanceSettings
): Promise<void> {
  await applyHydratedSettings(settings, true);
}

async function hydrateFromDesktop(): Promise<void> {
  const api = deepwriteApi()?.appearance;
  if (!api) {
    hydrated = true;
    return;
  }
  try {
    const [snapshot] = await Promise.all([
      api.list(),
      hydrateAppearanceFontCatalog()
    ]);
    if (!snapshot.persisted) {
      const legacyRaw = uiStorage().getItem(LEGACY_STORAGE_KEY);
      if (legacyRaw) {
        const legacy = parseAppearanceSettings(
          JSON.parse(legacyRaw) as unknown
        );
        if (legacy) {
          const normalized = await normalizeLoadedFontSelections(legacy);
          applySettings(normalized);
          await api.save(normalized);
          clearLegacyStorage();
          return;
        }
      }
      clearLegacyStorage();
      return;
    }
    await applyHydratedSettings(snapshot.settings, true);
    clearLegacyStorage();
  } catch {
    // Keep the bootstrapped theme (legacy localStorage or defaults) if hydration fails.
  } finally {
    hydrated = true;
  }
}

function initialize(): void {
  if (initialized) return;
  initialized = true;
  media.addEventListener("change", handleSystemSchemeChange);
  if (!detachedKey) window.addEventListener?.("resize", handleWindowResize);
  effectScope(true).run(() => {
    watch(
      () => [
        state.mode,
        state.systemScheme,
        state.uiFontFamily,
        state.editorFontFamily,
        state.light,
        state.dark
      ],
      () => {
        if (suppressPersist) return;
        applyToDocument();
        persist();
      },
      { deep: true, flush: "sync" }
    );
  });
  applyToDocument();
  hydratePromise = hydrateFromDesktop();
}

function handleSystemSchemeChange(event: MediaQueryListEvent): void {
  state.systemScheme = event.matches ? "dark" : "light";
}

export function setAppearanceMode(mode: AppearanceMode): void {
  state.mode = mode;
}

function sanitizeUiFontFamily(
  value: unknown,
  fallback: AppearanceUiFontSelection
): AppearanceUiFontSelection {
  return parseUiFontSelection(value) ?? fallback;
}

function sanitizeEditorFontFamily(
  value: unknown,
  fallback: AppearanceEditorFontSelection
): AppearanceEditorFontSelection {
  return parseEditorFontSelection(value) ?? fallback;
}

export async function setUiFontFamily(family: string): Promise<void> {
  const intent = ++uiFontSelectionIntent;
  const parsed = parseUiFontSelection(family);
  if (!parsed || parsed === state.uiFontFamily) return;
  if (isAppearanceCustomFontId(parsed)) {
    await ensureAppearanceFontLoaded(parsed);
  }
  if (intent !== uiFontSelectionIntent) return;
  state.uiFontFamily = parsed;
}

export async function setEditorFontFamily(family: string): Promise<void> {
  const intent = ++editorFontSelectionIntent;
  const parsed = parseEditorFontSelection(family);
  if (!parsed || parsed === state.editorFontFamily) return;
  if (isAppearanceCustomFontId(parsed)) {
    await ensureAppearanceFontLoaded(parsed);
  }
  if (intent !== editorFontSelectionIntent) return;
  state.editorFontFamily = parsed;
}

export function updateTheme(
  scheme: ColorScheme,
  patch: Partial<ThemeConfig>
): void {
  Object.assign(state[scheme], patch);
}

export function applyThemePreset(scheme: ColorScheme, presetId: string): void {
  const preset = themePresets.find((item) => item.id === presetId);
  if (!preset) return;
  Object.assign(state[scheme], { preset: preset.id, ...preset[scheme] });
}

export function importTheme(scheme: ColorScheme, value: unknown): void {
  Object.assign(state[scheme], sanitizeAppearanceTheme(value, scheme), {
    preset: "custom"
  });
}

export function resetTheme(scheme: ColorScheme): void {
  Object.assign(state[scheme], defaultAppearanceTheme(scheme));
}

async function saveStartupWindowSize(capture: boolean): Promise<void> {
  pendingWindowSizeCapture = false;
  await flush();
  const api = deepwriteApi()?.appearance;
  if (!api) throw new Error("Desktop appearance API unavailable");
  const settings = captureSettings();
  if (!capture) settings.startupWindowSize = null;
  const snapshot = await api.save(settings, {
    captureCurrentWindowSize: capture
  });
  state.startupWindowSize = snapshot.settings.startupWindowSize;
}

export function useAppearance() {
  initialize();
  return {
    state: readonly(state),
    resolvedScheme,
    activeTheme,
    setMode: setAppearanceMode,
    setUiFontFamily,
    setEditorFontFamily,
    applyDesktopSettings,
    updateTheme,
    applyPreset: applyThemePreset,
    importTheme,
    resetTheme,
    flush,
    saveStartupWindowSize,
    whenReady: () => hydratePromise ?? Promise.resolve()
  };
}

export function serializeTheme(scheme: ColorScheme): string {
  return serializeAppearanceThemeFile(scheme, state[scheme]);
}
