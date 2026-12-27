import { describe, expect, it } from "vitest";
import {
  CommandEnvelopeSchema,
  VoiceSettingsInputSchema,
  VoiceSettingsSchema,
  VoiceTranscribeInputSchema,
  createDefaultVoiceSettings,
  createEnvelope
} from "./index";

function input() {
  const settings = createDefaultVoiceSettings();
  return {
    ...settings,
    profiles: settings.profiles.map(({ id, model }) => ({
      id,
      model,
      baseUrl: id === "official-site" ? "" : "https://voice.example.test/v1"
    }))
  };
}

describe("voice contracts", () => {
  it("keeps independent profiles and rejects ambiguous configuration", () => {
    const defaults = createDefaultVoiceSettings();
    expect(defaults.profiles.map((profile) => profile.id)).toEqual([
      "mimo-token-plan",
      "mimo-api",
      "aliyun-token-plan",
      "aliyun-api",
      "deepseek-api",
      "official-site"
    ]);
    expect(defaults.profiles[4]).toEqual({
      id: "deepseek-api",
      baseUrl: "https://api.deepseek.com",
      model: "deepseek-asr",
      hasApiKey: false
    });
    expect(VoiceSettingsInputSchema.parse(input()).profiles).toHaveLength(6);
    const duplicate = input();
    duplicate.profiles[1]!.id = duplicate.profiles[0]!.id;
    expect(VoiceSettingsInputSchema.safeParse(duplicate).success).toBe(false);
    const insecure = input();
    insecure.profiles[0]!.baseUrl = "http://voice.example.test/v1";
    expect(VoiceSettingsInputSchema.safeParse(insecure).success).toBe(false);
    insecure.profiles[0]!.baseUrl =
      "https://voice.example.test/?key=invalid-placeholder";
    expect(VoiceSettingsInputSchema.safeParse(insecure).success).toBe(false);
    insecure.profiles[0]!.baseUrl = "invalid-url";
    expect(VoiceSettingsInputSchema.safeParse(insecure).success).toBe(false);
    const deepseekHttp = input();
    deepseekHttp.profiles[4]!.baseUrl = "http://api.deepseek.com";
    expect(VoiceSettingsInputSchema.safeParse(deepseekHttp).success).toBe(
      false
    );
  });

  it.each([
    { apiKey: "private" },
    { baseUrl: "https://private.example.test" },
    { model: "other" }
  ])("rejects site ASR overrides %o", (override) => {
    const settings = input();
    Object.assign(
      settings.profiles.find((profile) => profile.id === "official-site")!,
      override
    );
    expect(VoiceSettingsInputSchema.safeParse(settings).success).toBe(false);
  });

  it("never accepts credentials as public settings", () => {
    const settings = createDefaultVoiceSettings();
    const profiles = settings.profiles.map((profile) => ({
      ...profile,
      baseUrl: "https://voice.example.test/v1",
      apiKey: "invalid-placeholder"
    }));
    expect(
      VoiceSettingsSchema.safeParse({ ...settings, profiles }).success
    ).toBe(false);
  });

  it("routes voice commands through envelopes and rejects oversized or injected input", () => {
    expect(
      CommandEnvelopeSchema.parse(
        createEnvelope("voice.saveSettings", input(), { id: "voice_test" })
      ).type
    ).toBe("voice.saveSettings");
    const recording = {
      requestId: "voice_test",
      profileId: "mimo-api",
      audioBase64: "A".repeat(64),
      durationMs: 1000
    };
    expect(VoiceTranscribeInputSchema.safeParse(recording).success).toBe(true);
    expect(
      VoiceTranscribeInputSchema.safeParse({
        ...recording,
        profileId: "official-site"
      }).success
    ).toBe(false);
    expect(
      VoiceTranscribeInputSchema.safeParse({
        ...recording,
        apiKey: "invalid-placeholder"
      }).success
    ).toBe(false);
    expect(
      VoiceTranscribeInputSchema.safeParse({
        ...recording,
        durationMs: 600_001
      }).success
    ).toBe(false);
    expect(
      VoiceTranscribeInputSchema.safeParse({
        ...recording,
        audioBase64: "A".repeat(26_000_001)
      }).success
    ).toBe(false);
  });
});
