import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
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
import type { TextSelectionRange } from "../utils/boundedTextHistory";
import { readAloudSource, readingParagraph } from "../utils/readAloud";
import { richMarkdownEditorAt } from "../utils/richMarkdownBridge";
import { useReadAloudFollow } from "./useReadAloudFollow";
import { TTS_SPEED_PRESETS } from "./voiceTtsOptions";
import { siteKeyRevision, siteToolActivity } from "./siteOfficialQuotaRequests";
import {
  applyVoiceTtsLocalStatus,
  applyVoiceTtsSettings,
  toVoiceTtsSettingsInput,
  useVoiceTtsState
} from "./useVoiceTtsState";
import type {
  TtsPlaybackPosition,
  TtsStreamPlayer
} from "../utils/ttsStreamPlayer";

const t = registerFeatureMessages("components.editorReadAloud", {
  "zh-CN": editorReadAloudZh,
  "en-US": editorReadAloudEn
});

export type EditorReadAloudState = "idle" | "connecting" | "playing" | "paused";

export interface EditorReadAloudOptions {
  ownerKey: () => string;
  getText: () => string;
  getEditor?: () => HTMLElement | null;
  resumeOnStop?: boolean;
  onRequireSetup?: () => void;
}

interface ReadAloudBookmark {
  site: boolean;
  text: string;
  selection: boolean;
  voiceKey: string;
  totalSegments: number;
  position: TtsPlaybackPosition;
}

interface ActiveReadAloudSession {
  site: boolean;
  ownerKey: string;
  requestId: string;
  player: TtsStreamPlayer;
  firstIncompleteSegment: number;
  streamStarted: boolean;
  upstreamPaused: boolean;
  failure?: string;
  rememberPosition: () => void;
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
    if (active.site) siteToolActivity.value++;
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
  if (active.site && (event.kind === "tts-done" || event.kind === "tts-error"))
    siteToolActivity.value++;
  switch (event.kind) {
    case "tts-start":
      if (event.totalSegments > 0) totalSegments.value = event.totalSegments;
      break;
    case "tts-chunk":
      if (state.value === "connecting") state.value = "playing";
      totalSegments.value = event.totalSegments;
      active.player.enqueuePcm16Base64(
        event.pcm16Base64,
        event.sampleRate,
        event.segmentIndex,
        event.paragraphStart
      );
      break;
    case "tts-segment-done":
      active.player.markSegmentComplete();
      active.firstIncompleteSegment = event.segmentIndex + 1;
      totalSegments.value = event.totalSegments;
      break;
    case "tts-done":
      if (event.totalSegments > 0) totalSegments.value = event.totalSegments;
      active.player.markStreamComplete();
      break;
    case "tts-error":
      if (event.cancelled) {
        // Discard buffered PCM and do not bookmark a session tied to the previous key.
        endSession(active, false);
        uiMessage.warning(event.message);
        break;
      }
      // A later request can fail while earlier segments are still playing.
      active.failure = event.message;
      active.player.markStreamComplete();
      break;
  }
}

export interface UseEditorReadAloudResult {
  isCurrentOwner: ComputedRef<boolean>;
  hasSelection: Ref<boolean>;
  paragraph: ComputedRef<TextSelectionRange | undefined>;
  followPaused: ComputedRef<boolean>;
  resumeFollowing(): void;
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
  let bookmark: ReadAloudBookmark | undefined;
  const isCurrentOwner = computed(
    () => activeOwnerKey.value === options.ownerKey()
  );
  const status = computed<EditorReadAloudState>(() =>
    isCurrentOwner.value ? state.value : "idle"
  );

  const hasSelection = ref(false);
  const current = shallowRef<{ content: string; offset: number }>();
  const paragraph = computed(() => {
    const position = current.value;
    if (
      !position ||
      status.value === "idle" ||
      position.content !== options.getText()
    )
      return undefined;
    return readingParagraph(position.content, position.offset);
  });
  const follow = useReadAloudFollow(options.getEditor, paragraph);

  function selectedRange(): TextSelectionRange | undefined {
    if (!ttsState.settings.value.readSelectionOnly) return undefined;
    const editor = options.getEditor?.();
    if (!editor) return undefined;
    if (editor instanceof HTMLTextAreaElement) {
      return { start: editor.selectionStart, end: editor.selectionEnd };
    }
    const selection = window.getSelection();
    if (
      !selection?.anchorNode ||
      selection.isCollapsed ||
      !editor.contains(selection.anchorNode)
    )
      return undefined;
    return richMarkdownEditorAt(editor)?.selection();
  }

  if (options.getEditor) {
    watch(
      [options.getEditor, () => ttsState.settings.value.readSelectionOnly],
      ([element, enabled], _, cleanup) => {
        function refresh() {
          const range = selectedRange();
          hasSelection.value = Boolean(
            range && options.getText().slice(range.start, range.end).trim()
          );
        }
        hasSelection.value = false;
        if (!element || !enabled) return;
        refresh();
        document.addEventListener("selectionchange", refresh);
        cleanup(() => document.removeEventListener("selectionchange", refresh));
      },
      { flush: "post" }
    );
  }

  async function start(): Promise<void> {
    const api = voiceTtsApi();
    if (!api) {
      uiMessage.warning(t("readAloudUnavailable"));
      return;
    }
    // The player only matters once reading starts; keep it out of app startup.
    const [{ createTtsStreamPlayer }] = await Promise.all([
      import("../utils/ttsStreamPlayer"),
      ttsState.ensureLoaded()
    ]);
    if (!ttsState.isActiveProfileReady.value) {
      uiMessage.warning(t("configureTtsFirst"));
      options.onRequireSetup?.();
      return;
    }
    const content = options.getText();
    const {
      text,
      selection,
      start: sourceStart
    } = readAloudSource(content, selectedRange());
    if (!text) {
      uiMessage.warning(t("emptyText"));
      return;
    }
    stopActiveSession();
    const ownerKey = options.ownerKey();
    const profile = ttsState.activeProfile.value;
    const voiceKey = JSON.stringify([
      profile.id,
      profile.baseUrl,
      profile.model,
      profile.voice
    ]);
    const saved =
      bookmark?.text === text &&
      bookmark.selection === selection &&
      bookmark.voiceKey === voiceKey
        ? bookmark
        : undefined;
    bookmark = undefined;
    const position = saved?.position;
    const cached = Boolean(position?.remainder.length);
    const startSegmentIndex = (position?.segmentIndex ?? 0) + (cached ? 1 : 0);
    const requestId = createId("tts_req");
    const player = createTtsStreamPlayer({
      onLevel: updateLevel,
      onSegment: (index, paragraphStart) => {
        if (session !== active) return;
        segmentIndex.value = index;
        const offset = sourceStart + paragraphStart;
        if (options.getEditor && current.value?.offset !== offset)
          current.value = { content, offset };
      },
      onBackpressureChange: (paused) => {
        if (session !== active) return;
        active.upstreamPaused = paused;
        if (!active.streamStarted) return;
        void api.setPaused?.({ requestId, paused }).catch(() => undefined);
      },
      onEnded: () => {
        if (session !== active) return;
        if (active.failure !== undefined) {
          active.rememberPosition();
          uiMessage.error(
            t("readAloudFailed", {
              message: formatError(new Error(active.failure), t("unknownError"))
            })
          );
        }
        endSession(active, false);
      }
    });
    const active: ActiveReadAloudSession = {
      site: profile.id === "official-site",
      ownerKey,
      requestId,
      player,
      firstIncompleteSegment: startSegmentIndex,
      streamStarted: false,
      upstreamPaused: false,
      rememberPosition() {
        if (options.resumeOnStop === false || !totalSegments.value) return;
        const position = player.getPosition(active.firstIncompleteSegment);
        if (position.segmentIndex >= totalSegments.value) return;
        bookmark = {
          site: active.site,
          text,
          selection,
          voiceKey,
          totalSegments: totalSegments.value,
          position
        };
      },
      unsubscribe: () => undefined
    };
    const unsubscribe = api.subscribe((event) =>
      handleStreamEvent(active, event)
    );
    active.unsubscribe = () => {
      current.value = undefined;
      unsubscribe();
    };
    session = active;
    activeOwnerKey.value = ownerKey;
    state.value = cached ? "playing" : "connecting";
    segmentIndex.value = position?.segmentIndex ?? 0;
    totalSegments.value = saved?.totalSegments ?? 0;
    audioLevel.value = 0;
    const rate = ttsState.settings.value.speed;
    speed.value = rate;
    player.start(rate, position);
    if (saved && startSegmentIndex === saved.totalSegments) {
      player.markStreamComplete();
      return;
    }
    try {
      const result = await api.speakStream({
        requestId,
        text,
        startSegmentIndex
      });
      if (session !== active) return;
      active.streamStarted = true;
      if (active.upstreamPaused) {
        void api
          .setPaused?.({ requestId, paused: true })
          .catch(() => undefined);
      }
      if (result.totalSegments > 0) totalSegments.value = result.totalSegments;
    } catch (error) {
      if (session !== active) return;
      active.failure = formatError(error, t("unknownError"));
      player.markStreamComplete();
    }
  }

  function togglePause(): void {
    if (!session || session.ownerKey !== options.ownerKey()) return;
    if (state.value === "playing") {
      session.player.pause();
      state.value = "paused";
      audioLevel.value = 0;
    } else if (state.value === "paused") {
      state.value = "playing";
      session.player.resume();
    }
  }

  function stop(): void {
    if (!session || session.ownerKey !== options.ownerKey()) return;
    session.rememberPosition();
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

  watch(siteKeyRevision, () => {
    if (bookmark?.site) bookmark = undefined;
    if (session?.site && session.ownerKey === options.ownerKey())
      stopActiveSession();
  });

  watch(
    options.ownerKey,
    (_next, previous) => {
      bookmark = undefined;
      if (session && session.ownerKey === previous) stopActiveSession();
    },
    { flush: "sync" }
  );

  onScopeDispose(() => {
    if (session && session.ownerKey === options.ownerKey()) stopActiveSession();
  });

  return {
    isCurrentOwner,
    hasSelection,
    paragraph,
    ...follow,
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
