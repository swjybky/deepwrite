import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CommandEnvelopeSchema,
  VoiceSettingsSchema,
  VoiceTtsSettingsSchema,
  createDefaultVoiceSettings,
  createDefaultVoiceTtsSettings
} from "@deepwrite/contracts";
import { VOICE_TTS_EVENT_CHANNEL } from "@deepwrite/contracts/preload";

const { invoke, on, removeListener } = vi.hoisted(() => ({
  invoke: vi.fn(),
  on: vi.fn(),
  removeListener: vi.fn()
}));
vi.mock("../../preload/invoke", () => ({
  invokeCommand: invoke,
  browserId: () => "voice_command_test"
}));
vi.mock("electron", () => ({
  ipcRenderer: { on, removeListener }
}));
import { voice } from "../../preload/voice-api";

describe("voice preload and Main contract boundary", () => {
  beforeEach(() => {
    invoke.mockReset();
    on.mockReset();
    removeListener.mockReset();
  });

  it("exposes settings and rejects secret-bearing payloads at the Main contract schema", async () => {
    const settings = createDefaultVoiceSettings();
    invoke.mockResolvedValue(settings);
    await expect(voice.getSettings()).resolves.toEqual(settings);
    expect(
      VoiceSettingsSchema.safeParse({
        ...settings,
        apiKey: "invalid-placeholder"
      }).success
    ).toBe(false);
  });

  it("forwards recording input and rejects invalid duration at the Main boundary", async () => {
    invoke.mockResolvedValue({});
    await voice.transcribe({
      requestId: "voice_test",
      profileId: "mimo-api",
      audioBase64: "invalid",
      durationMs: 200_000
    });
    expect(
      CommandEnvelopeSchema.safeParse(invoke.mock.lastCall?.[0]).success
    ).toBe(false);
  });

  it("routes cancellation and OS permission commands", async () => {
    invoke.mockResolvedValueOnce({ cancelled: true });
    await expect(
      voice.cancel({ requestId: "voice_test" })
    ).resolves.toBeUndefined();
    const cancelCommand = invoke.mock.calls[0]![0];
    expect(CommandEnvelopeSchema.safeParse(cancelCommand).success).toBe(true);
    expect(cancelCommand).toMatchObject({
      type: "voice.cancel",
      payload: { requestId: "voice_test" }
    });
    invoke.mockResolvedValueOnce(true);
    await expect(voice.requestMicrophoneAccess()).resolves.toBe(true);
  });

  it("exposes read-aloud commands and rejects invalid settings at the Main boundary", async () => {
    const settings = createDefaultVoiceTtsSettings();
    invoke.mockResolvedValueOnce(settings);
    await expect(voice.tts.getSettings()).resolves.toEqual(settings);
    const getCommand = invoke.mock.lastCall?.[0];
    expect(CommandEnvelopeSchema.safeParse(getCommand).success).toBe(true);
    expect(getCommand).toMatchObject({ type: "voice.tts.getSettings" });

    invoke.mockResolvedValueOnce({ requestId: "tts_test", totalSegments: 2 });
    await expect(
      voice.tts.speakStream({ requestId: "tts_test", text: "正文。" })
    ).resolves.toEqual({ requestId: "tts_test", totalSegments: 2 });
    const speakCommand = invoke.mock.lastCall?.[0];
    expect(CommandEnvelopeSchema.safeParse(speakCommand).success).toBe(true);
    expect(speakCommand).toMatchObject({
      type: "voice.tts.speakStream",
      payload: { requestId: "tts_test", text: "正文。" }
    });

    const invalid = {
      activeProfileId: settings.activeProfileId,
      editorButtonEnabled: settings.editorButtonEnabled,
      readSelectionOnly: settings.readSelectionOnly,
      speed: settings.speed,
      localMirrorBaseUrl: settings.localMirrorBaseUrl,
      localCustomDir: settings.localCustomDir,
      profiles: settings.profiles.map(({ id, baseUrl, model, voice }) => ({
        id,
        baseUrl,
        model,
        voice
      }))
    };
    invalid.profiles[0]!.baseUrl = "http://voice.example.test";
    invoke.mockResolvedValueOnce({});
    await voice.tts.saveSettings(invalid);
    expect(
      CommandEnvelopeSchema.safeParse(invoke.mock.lastCall?.[0]).success
    ).toBe(false);

    invoke.mockResolvedValueOnce({});
    await expect(
      voice.tts.cancel({ requestId: "tts_test" })
    ).resolves.toBeUndefined();
    expect(invoke.mock.lastCall?.[0]).toMatchObject({
      type: "voice.tts.cancel",
      payload: { requestId: "tts_test" }
    });

    invoke.mockResolvedValueOnce({});
    await expect(
      voice.tts.setPaused?.({ requestId: "tts_test", paused: true })
    ).resolves.toBeUndefined();
    const setPausedCommand = invoke.mock.lastCall?.[0];
    expect(CommandEnvelopeSchema.safeParse(setPausedCommand).success).toBe(
      true
    );
    expect(setPausedCommand).toMatchObject({
      type: "voice.tts.setPaused",
      payload: { requestId: "tts_test", paused: true }
    });
  });

  it("subscribes to read-aloud stream events and unsubscribes cleanly", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const listener = vi.fn();
    const unsubscribe = voice.tts.subscribe(listener);
    expect(on).toHaveBeenCalledWith(
      VOICE_TTS_EVENT_CHANNEL,
      expect.any(Function)
    );
    const handler = on.mock.calls[0]![1] as (
      event: unknown,
      payload: unknown
    ) => void;
    const event = {
      kind: "tts-done" as const,
      requestId: "tts_test",
      totalSegments: 2
    };
    handler({}, event);
    expect(listener).toHaveBeenCalledWith(event);
    handler({}, null);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    expect(removeListener).toHaveBeenCalledWith(
      VOICE_TTS_EVENT_CHANNEL,
      handler
    );
    warn.mockRestore();
  });

  it("validates public read-aloud settings without API keys", () => {
    const settings = createDefaultVoiceTtsSettings();
    expect(VoiceTtsSettingsSchema.safeParse(settings).success).toBe(true);
    expect(
      VoiceTtsSettingsSchema.safeParse({
        ...settings,
        profiles: settings.profiles.map((profile) => ({
          ...profile,
          apiKey: "invalid-placeholder"
        }))
      }).success
    ).toBe(false);
  });
});
