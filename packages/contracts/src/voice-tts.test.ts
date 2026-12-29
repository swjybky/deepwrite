import { describe, expect, it } from "vitest";
import {
  CommandEnvelopeSchema,
  VOICE_TTS_MAX_TEXT_LENGTH,
  VoiceTtsSettingsInputSchema,
  VoiceTtsSettingsSchema,
  VoiceTtsSpeakStreamInputSchema,
  createDefaultVoiceTtsSettings,
  createEnvelope,
  type VoiceTtsStreamEvent
} from "./index";

function input() {
  const settings = createDefaultVoiceTtsSettings();
  return {
    ...settings,
    profiles: settings.profiles.map(({ id, baseUrl, model, voice }) => ({
      id,
      baseUrl,
      model,
      voice
    }))
  };
}

describe("voice read-aloud contracts", () => {
  it("starts with independent profiles and safe defaults", () => {
    const settings = createDefaultVoiceTtsSettings();
    expect(settings.activeProfileId).toBe("mimo-token-plan");
    expect(settings.editorButtonEnabled).toBe(false);
    expect(settings.readSelectionOnly).toBe(true);
    expect(settings.speed).toBe(1);
    expect(settings.localMirrorBaseUrl).toBe("");
    expect(settings.localCustomDir).toBe("");
    expect(settings.profiles.map((profile) => profile.id)).toEqual([
      "mimo-token-plan",
      "mimo-api",
      "aliyun-token-plan",
      "aliyun-api",
      "deepseek-api",
      "openai-compatible",
      "local-kokoro",
      "official-site"
    ]);
    expect(
      settings.profiles.find((profile) => profile.id === "deepseek-api")
    ).toEqual({
      id: "deepseek-api",
      baseUrl: "https://api.deepseek.com",
      model: "deepseek-tts",
      voice: "stella",
      hasApiKey: false
    });
    expect(settings.profiles.every((profile) => !profile.hasApiKey)).toBe(true);
    expect(VoiceTtsSettingsSchema.safeParse(settings).success).toBe(true);
    expect(VoiceTtsSettingsInputSchema.safeParse(input()).success).toBe(true);
  });

  it("enforces per-profile URL rules", () => {
    const insecure = input();
    insecure.profiles[0]!.baseUrl = "http://voice.example.test/v1";
    expect(VoiceTtsSettingsInputSchema.safeParse(insecure).success).toBe(false);

    const query = input();
    query.profiles[1]!.baseUrl =
      "https://voice.example.test/v1?key=invalid-placeholder";
    expect(VoiceTtsSettingsInputSchema.safeParse(query).success).toBe(false);

    const deepseek = input();
    const deepseekProfile = deepseek.profiles.find(
      (profile) => profile.id === "deepseek-api"
    )!;
    deepseekProfile.baseUrl = "http://127.0.0.1:8880/v1";
    expect(VoiceTtsSettingsInputSchema.safeParse(deepseek).success).toBe(false);
    deepseekProfile.baseUrl = "https://api.deepseek.com?key=invalid";
    expect(VoiceTtsSettingsInputSchema.safeParse(deepseek).success).toBe(false);
    deepseekProfile.baseUrl = "https://api.deepseek.com/v1";
    expect(VoiceTtsSettingsInputSchema.safeParse(deepseek).success).toBe(true);

    const localServer = input();
    const openAiProfile = localServer.profiles.find(
      (profile) => profile.id === "openai-compatible"
    )!;
    openAiProfile.baseUrl = "http://127.0.0.1:8880/v1";
    expect(VoiceTtsSettingsInputSchema.safeParse(localServer).success).toBe(
      true
    );
    openAiProfile.baseUrl = "http://localhost:8880/v1";
    expect(VoiceTtsSettingsInputSchema.safeParse(localServer).success).toBe(
      true
    );
    openAiProfile.baseUrl = "http://192.168.1.8:8880/v1";
    expect(VoiceTtsSettingsInputSchema.safeParse(localServer).success).toBe(
      false
    );

    const localModel = input();
    localModel.profiles.find(
      (profile) => profile.id === "local-kokoro"
    )!.baseUrl = "https://voice.example.test";
    expect(VoiceTtsSettingsInputSchema.safeParse(localModel).success).toBe(
      false
    );
  });

  it.each([
    { apiKey: "private" },
    { baseUrl: "https://private.example.test" },
    { model: "other" },
    { voice: "custom" }
  ])("rejects site TTS overrides %o", (override) => {
    const settings = input();
    Object.assign(
      settings.profiles.find((profile) => profile.id === "official-site")!,
      override
    );
    expect(VoiceTtsSettingsInputSchema.safeParse(settings).success).toBe(false);
  });

  it("requires unique profiles and rejects ambiguous configuration", () => {
    const duplicate = input();
    duplicate.profiles[1]!.id = duplicate.profiles[0]!.id;
    expect(VoiceTtsSettingsInputSchema.safeParse(duplicate).success).toBe(
      false
    );

    const missing = input();
    missing.profiles.pop();
    expect(VoiceTtsSettingsInputSchema.safeParse(missing).success).toBe(false);

    const secret = input();
    expect(
      VoiceTtsSettingsSchema.safeParse({
        ...secret,
        profiles: secret.profiles.map((profile) => ({
          ...profile,
          apiKey: "invalid-placeholder"
        }))
      }).success
    ).toBe(false);
  });

  it("validates speed, mirror addresses and directory fields", () => {
    const slow = input();
    slow.speed = 0.4;
    expect(VoiceTtsSettingsInputSchema.safeParse(slow).success).toBe(false);
    slow.speed = 2.1;
    expect(VoiceTtsSettingsInputSchema.safeParse(slow).success).toBe(false);
    slow.speed = 2;

    const mirror = input();
    mirror.localMirrorBaseUrl = "https://gh-proxy.org";
    expect(VoiceTtsSettingsInputSchema.safeParse(mirror).success).toBe(true);
    mirror.localMirrorBaseUrl = "http://gh-proxy.org";
    expect(VoiceTtsSettingsInputSchema.safeParse(mirror).success).toBe(false);
    mirror.localMirrorBaseUrl = "https://gh-proxy.org/?token=invalid";
    expect(VoiceTtsSettingsInputSchema.safeParse(mirror).success).toBe(false);

    const dir = input();
    dir.localCustomDir = "x".repeat(1025);
    expect(VoiceTtsSettingsInputSchema.safeParse(dir).success).toBe(false);
  });

  it("validates read-aloud requests without accepting unknown fields", () => {
    const request = { requestId: "tts_test", text: "第一段。" };
    expect(VoiceTtsSpeakStreamInputSchema.safeParse(request).success).toBe(
      true
    );
    expect(
      VoiceTtsSpeakStreamInputSchema.safeParse({
        ...request,
        text: "x".repeat(VOICE_TTS_MAX_TEXT_LENGTH + 1)
      }).success
    ).toBe(false);
    expect(
      VoiceTtsSpeakStreamInputSchema.safeParse({
        ...request,
        requestId: "invalid request id"
      }).success
    ).toBe(false);
    expect(
      VoiceTtsSpeakStreamInputSchema.safeParse({
        ...request,
        apiKey: "invalid-placeholder"
      }).success
    ).toBe(false);
    expect(
      VoiceTtsSpeakStreamInputSchema.safeParse({ ...request, speed: 0.5 })
        .success
    ).toBe(true);
    expect(
      VoiceTtsSpeakStreamInputSchema.safeParse({ ...request, speed: 2.1 })
        .success
    ).toBe(false);
  });

  it("routes every read-aloud command through envelopes", () => {
    const commands = [
      ["voice.tts.getSettings", {}],
      ["voice.tts.saveSettings", input()],
      ["voice.tts.speakStream", { requestId: "tts_test", text: "正文" }],
      ["voice.tts.cancel", { requestId: "tts_test" }],
      ["voice.tts.setPaused", { requestId: "tts_test", paused: true }],
      ["voice.tts.getLocalStatus", {}],
      ["voice.tts.installLocal", { mirrorBaseUrl: "https://gh-proxy.org" }],
      ["voice.tts.cancelLocalInstall", {}],
      ["voice.tts.uninstallLocal", {}],
      ["voice.tts.chooseLocalDirectory", {}]
    ] as const;
    for (const [type, payload] of commands) {
      const parsed = CommandEnvelopeSchema.parse(
        createEnvelope(type, payload, { id: "cmd_tts_test" })
      );
      expect(parsed.type).toBe(type);
    }
    expect(
      CommandEnvelopeSchema.safeParse(
        createEnvelope(
          "voice.tts.speakStream",
          { requestId: "tts_test", text: "正文", apiKey: "invalid" },
          { id: "cmd_tts_test" }
        )
      ).success
    ).toBe(false);
  });

  it("exposes a discriminated streaming event union", () => {
    const events: VoiceTtsStreamEvent[] = [
      {
        kind: "tts-start",
        requestId: "tts_test",
        totalSegments: 2,
        sampleRate: 24_000
      },
      {
        kind: "tts-chunk",
        paragraphStart: 0,
        requestId: "tts_test",
        segmentIndex: 0,
        totalSegments: 2,
        pcm16Base64: "AAAA",
        sampleRate: 24_000
      },
      {
        kind: "tts-segment-done",
        requestId: "tts_test",
        segmentIndex: 0,
        totalSegments: 2
      },
      { kind: "tts-done", requestId: "tts_test", totalSegments: 2 },
      { kind: "tts-error", requestId: "tts_test", message: "失败" },
      {
        kind: "local-status",
        status: {
          state: "not-installed",
          platformSupported: true,
          runtimeInstalled: false,
          modelInstalled: false,
          installDir: "/tmp/tts-local",
          runtimeVersion: "2.0.3",
          modelId: "kokoro-int8-multi-lang-v1_1"
        }
      }
    ];
    expect(events.map((event) => event.kind)).toEqual([
      "tts-start",
      "tts-chunk",
      "tts-segment-done",
      "tts-done",
      "tts-error",
      "local-status"
    ]);
  });
});
