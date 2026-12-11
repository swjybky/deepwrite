import {
  computed,
  onScopeDispose,
  ref,
  watch,
  type ComputedRef,
  type Ref
} from "vue";
import type { VoiceTtsStreamEvent } from "@deepwrite/contracts";
import { createId } from "@deepwrite/shared";
import { deepwriteApi } from "../api/deepwrite";
import { registerFeatureMessages } from "../i18n";
import editorReadAloudZh from "../i18n/messages/components/editorReadAloud/zh-CN";
import editorReadAloudEn from "../i18n/messages/components/editorReadAloud/en-US";
import { formatError } from "../i18n/errors";
import { uiMessage } from "../ui-feedback";
import { TTS_SPEED_PRESETS } from "./voiceTtsOptions";
import {
  applyVoiceTtsLocalStatus,
  applyVoiceTtsSettings,
  toVoiceTtsSettingsInput,
  useVoiceTtsState
} from "./useVoiceTtsState";
import {
  createTtsStreamPlayer,
  type TtsStreamPlayer
} from "../utils/ttsStreamPlayer";

const t = registerFeatureMessages("components.editorReadAloud", {
  "zh-CN": editorReadAloudZh,
  "en-US": editorReadAloudEn
});

export type EditorReadAloudState = "idle" | "connecting" | "playing" | "paused";

export interface EditorReadAloudOptions {
  ownerKey: () => string;
  getText: () => string;
  getSelectedText?: () => string;
  onRequireSetup?: () => void;
}

interface ActiveReadAloudSession {
  ownerKey: string;
  requestId: string;
  player: TtsStreamPlayer;
  unsubscribe: () => void;
}

const activeOwnerKey = ref("");
const state = ref<EditorReadAloudState>("idle");
const segmentIndex = ref(0);
const totalSegments = ref(0);
const speed = ref(1);
const audioLevel = ref(0);
let session: ActiveReadAloudSession | undefined;

const ttsState = useVoiceTtsState();

function voiceTtsApi() {
  return deepwriteApi()?.voice?.tts;
}

function resetPlaybackState(): void {
  activeOwnerKey.value = "";
  state.value = "idle";
  segmentIndex.value = 0;
  totalSegments.value = 0;
  audioLevel.value = 0;
}

function endSession(
  active: ActiveReadAloudSession,
  cancelRequest: boolean
): void {
  if (session !== active) return;
  session = undefined;
  active.unsubscribe();
  active.player.stop();
  active.player.dispose();
  if (cancelRequest) {
    void voiceTtsApi()
      ?.cancel({ requestId: active.requestId })
      .catch(() => undefined);
  }
  resetPlaybackState();
}

function stopActiveSession(): void {
  if (!session) return;
  endSession(session, true);
}

function updateLevel(level: number): void {
  if (!Number.isFinite(level)) return;
  if (level <= 0) {
    audioLevel.value = 0;
    return;
  }
  audioLevel.value = audioLevel.value * 0.4 + level * 0.6;
}

async function persistSpeed(next: number): Promise<void> {
  const api = voiceTtsApi();
  if (!api || !ttsState.loaded.value) return;
  const previous = ttsState.settings.value;
  applyVoiceTtsSettings({ ...previous, speed: next });
  try {
    const result = await api.saveSettings(
      toVoiceTtsSettingsInput(ttsState.settings.value)
    );
    applyVoiceTtsSettings(result);
  } catch {
    applyVoiceTtsSettings(previous);
  }
}

function handleStreamEvent(
  active: ActiveReadAloudSession,
  event: VoiceTtsStreamEvent
): void {
  if (event.kind === "local-status") {
    applyVoiceTtsLocalStatus(event.status);
    return;
  }
  if (session !== active) return;
  if (event.requestId !== active.requestId) return;
  switch (event.kind) {
    case "tts-start":
      if (event.totalSegments > 0) totalSegments.value = event.totalSegments;
      break;
    case "tts-chunk":
      if (state.value === "connecting") state.value = "playing";
      segmentIndex.value = event.segmentIndex;
      totalSegments.value = event.totalSegments;
      active.player.enqueuePcm16Base64(event.pcm16Base64, event.sampleRate);
      break;
    case "tts-segment-done":
      segmentIndex.value = event.segmentIndex;
      totalSegments.value = event.totalSegments;
      break;
    case "tts-done":
      if (event.totalSegments > 0) totalSegments.value = event.totalSegments;
      active.player.markStreamComplete();
      break;
    case "tts-error": {
      endSession(active, false);
      uiMessage.error(
        t("readAloudFailed", {
          message: formatError(new Error(event.message), t("unknownError"))
        })
      );
      break;
    }
  }
}

export interface UseEditorReadAloudResult {
  isCurrentOwner: ComputedRef<boolean>;
  status: ComputedRef<EditorReadAloudState>;
  segmentIndex: Ref<number>;
  totalSegments: Ref<number>;
  speed: Ref<number>;
  audioLevel: Ref<number>;
  start(): Promise<void>;
  togglePause(): void;
  stop(): void;
  cycleSpeed(): void;
}

export function useEditorReadAloud(
  options: EditorReadAloudOptions
): UseEditorReadAloudResult {
  const isCurrentOwner = computed(
    () => activeOwnerKey.value === options.ownerKey()
  );
  const status = computed<EditorReadAloudState>(() =>
    isCurrentOwner.value ? state.value : "idle"
  );

  async function start(): Promise<void> {
    const api = voiceTtsApi();
    if (!api) {
      uiMessage.warning(t("readAloudUnavailable"));
      return;
    }
    await ttsState.ensureLoaded();
    if (!ttsState.isActiveProfileReady.value) {
      uiMessage.warning(t("configureTtsFirst"));
      options.onRequireSetup?.();
      return;
    }
    const selected = options.getSelectedText?.()?.trim() ?? "";
    const text = (
      ttsState.settings.value.readSelectionOnly && selected
        ? selected
        : options.getText()
    ).trim();
    if (!text) {
      uiMessage.warning(t("emptyText"));
      return;
    }
    stopActiveSession();
    const ownerKey = options.ownerKey();
    const requestId = createId("tts_req");
    const player = createTtsStreamPlayer({
      onLevel: updateLevel,
      onEnded: () => {
        const current = session;
        if (current && current.requestId === requestId)
          endSession(current, false);
      }
    });
    const active: ActiveReadAloudSession = {
      ownerKey,
      requestId,
      player,
      unsubscribe: () => undefined
    };
    active.unsubscribe = api.subscribe((event) =>
      handleStreamEvent(active, event)
    );
    session = active;
    activeOwnerKey.value = ownerKey;
    state.value = "connecting";
    segmentIndex.value = 0;
    totalSegments.value = 0;
    audioLevel.value = 0;
    const rate = ttsState.settings.value.speed;
    speed.value = rate;
    player.start(rate);
    try {
      const result = await api.speakStream({
        requestId,
        text,
        speed: rate
      });
      if (session !== active) return;
      if (result.totalSegments > 0) totalSegments.value = result.totalSegments;
    } catch (error) {
      if (session !== active) return;
      endSession(active, false);
      uiMessage.error(
        t("readAloudFailed", {
          message: formatError(error, t("unknownError"))
        })
      );
    }
  }

  function togglePause(): void {
    if (!session || session.ownerKey !== options.ownerKey()) return;
    if (state.value === "playing") {
      session.player.pause();
      state.value = "paused";
      audioLevel.value = 0;
    } else if (state.value === "paused") {
      session.player.resume();
      state.value = "playing";
    }
  }

  function stop(): void {
    if (!session || session.ownerKey !== options.ownerKey()) return;
    endSession(session, true);
  }

  function cycleSpeed(): void {
    if (!session || session.ownerKey !== options.ownerKey()) return;
    const index = TTS_SPEED_PRESETS.findIndex(
      (preset) => Math.abs(preset - speed.value) < 0.001
    );
    const next = TTS_SPEED_PRESETS[(index + 1) % TTS_SPEED_PRESETS.length]!;
    speed.value = next;
    session.player.setRate(next);
    void persistSpeed(next);
  }

  watch(
    options.ownerKey,
    (_next, previous) => {
      if (session && session.ownerKey === previous) stopActiveSession();
    },
    { flush: "sync" }
  );

  onScopeDispose(() => {
    if (session && session.ownerKey === options.ownerKey()) stopActiveSession();
  });

  return {
    isCurrentOwner,
    status,
    segmentIndex,
    totalSegments,
    speed,
    audioLevel,
    start,
    togglePause,
    stop,
    cycleSpeed
  };
}
